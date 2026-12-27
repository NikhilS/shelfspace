import {
  findEnrichmentDescriptor,
  formatEnrichmentProviderName,
} from '../constants/enrichmentDescriptors';
import type {
  EnrichmentTaskCounters,
  ProviderBackpressureSummary,
  StoredDagStageTelemetry,
} from '../schemas/enrichmentJob';
import type {EnrichmentKind} from '../types';

export interface EnrichmentProgressMetrics {
  readonly percent: number;
  readonly fraction: number;
  readonly isIndeterminate: boolean;
  readonly totalTasks: number;
  readonly settledTasks: number;
  readonly enrichedTasks: number;
  readonly neutralTasks: number;
  readonly failedTasks: number;
  readonly totalBooks: number;
  readonly settledBooks: number;
  readonly updatedBooks: number;
  readonly checkedBooks: number;
  readonly failedBooks: number;
}

export interface DagStageStepperItem {
  readonly stageIndex: number;
  readonly stageNumber: number;
  readonly totalStages: number;
  readonly label: string;
  readonly kinds: readonly EnrichmentKind[];
  readonly status: 'pending' | 'running' | 'completed';
  readonly totalTasks: number;
  readonly settledTasks: number;
  readonly percent: number;
}

export interface FormattedBackpressureNotice {
  readonly severity: 'paced' | 'cooldown';
  readonly headline: string;
  readonly waitSeconds: number;
}

const STAGE_KIND_SHORT_NAMES: Readonly<Record<EnrichmentKind, string>> = {
  synopsis: 'Summaries',
  coverImage: 'Covers',
  authorBio: 'Author Bios',
  series: 'Series',
  genre: 'Genres',
  temporal: 'Historical Eras',
  geo: 'Places',
  embedding: 'Theme Map',
};

/**
 * Formats a set of concurrent DAG stage kinds into a concise editorial phrase
 * (e.g., `"Summaries, Covers & Author Bios"` or `"Genres, Places, Historical Eras & Series"`).
 */
export function formatStageKindsHeadline(
  kinds: readonly EnrichmentKind[],
): string {
  const unique = Array.from(new Set(kinds));
  if (unique.length === 0) {
    return 'Book Details';
  }
  if (unique.length === 1) {
    return (
      findEnrichmentDescriptor(unique[0])?.label ??
      STAGE_KIND_SHORT_NAMES[unique[0]]
    );
  }
  const labels = unique.map(k => STAGE_KIND_SHORT_NAMES[k] ?? k);
  if (labels.length === 2) {
    return `${labels[0]} & ${labels[1]}`;
  }
  if (labels.length <= 4) {
    return `${labels.slice(0, -1).join(', ')} & ${labels[labels.length - 1]}`;
  }
  return `${labels.slice(0, 3).join(', ')} +${labels.length - 3} more`;
}

/**
 * Computes monotonic task-level completion metrics (`0..100%`) and non-alarming
 * book outcome breakdowns (`updated` vs neutral `checked` vs actual `failed`).
 */
export function computeEnrichmentProgressMetrics(input: {
  status?:
    'idle' | 'running' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  taskCounters?: Partial<EnrichmentTaskCounters> | null;
  totalBooks?: number;
  completedBooks?: number;
  checkedBooks?: number;
  failedBooks?: number;
  settledBooks?: number;
}): EnrichmentProgressMetrics {
  const totalBooks = Math.max(0, Math.floor(input.totalBooks ?? 0));
  const updatedBooks = Math.max(0, Math.floor(input.completedBooks ?? 0));
  const failedBooks = Math.max(0, Math.floor(input.failedBooks ?? 0));
  const checkedBooks = Math.max(0, Math.floor(input.checkedBooks ?? 0));
  const rawSettledBooks =
    input.settledBooks !== undefined
      ? Math.max(0, Math.floor(input.settledBooks))
      : updatedBooks + checkedBooks + failedBooks;
  const settledBooks =
    totalBooks > 0 ? Math.min(totalBooks, rawSettledBooks) : rawSettledBooks;

  const tc = input.taskCounters;
  const hasTaskCounters =
    Boolean(tc) && typeof tc?.totalTasks === 'number' && tc.totalTasks > 0;

  const totalTasks = hasTaskCounters
    ? Math.max(0, Math.floor(tc?.totalTasks ?? 0))
    : totalBooks;
  const enrichedTasks = hasTaskCounters
    ? Math.max(0, Math.floor(tc?.enrichedTasks ?? 0))
    : updatedBooks;
  const notApplicableTasks = hasTaskCounters
    ? Math.max(0, Math.floor(tc?.notApplicableTasks ?? 0))
    : checkedBooks;
  const unresolvedTasks = hasTaskCounters
    ? Math.max(0, Math.floor(tc?.unresolvedTasks ?? 0))
    : 0;
  const failedTasks = hasTaskCounters
    ? Math.max(0, Math.floor(tc?.failedTasks ?? 0))
    : failedBooks;

  const computedSettled =
    enrichedTasks + notApplicableTasks + unresolvedTasks + failedTasks;
  const rawSettledTasks =
    hasTaskCounters && typeof tc?.settledTasks === 'number'
      ? Math.max(computedSettled, Math.floor(tc.settledTasks))
      : computedSettled;

  const isTerminalDone = input.status === 'completed';
  const settledTasks = isTerminalDone
    ? totalTasks
    : totalTasks > 0
      ? Math.min(totalTasks, rawSettledTasks)
      : 0;

  const fraction =
    totalTasks > 0
      ? Math.min(1, Math.max(0, settledTasks / totalTasks))
      : isTerminalDone
        ? 1
        : 0;
  const percent = Math.round(fraction * 100);
  const isIndeterminate =
    (input.status === 'running' || input.status === 'cancelling') &&
    (totalTasks === 0 || settledTasks === 0);

  return {
    percent,
    fraction,
    isIndeterminate,
    totalTasks,
    settledTasks,
    enrichedTasks,
    neutralTasks: notApplicableTasks + unresolvedTasks,
    failedTasks,
    totalBooks,
    settledBooks,
    updatedBooks,
    checkedBooks,
    failedBooks,
  };
}

/**
 * Builds ordered stage-stepper descriptors from persisted DAG stage telemetry.
 */
export function buildStageStepperItems(
  dagStages: readonly StoredDagStageTelemetry[] | undefined,
): DagStageStepperItem[] {
  if (!dagStages || dagStages.length === 0) {
    return [];
  }
  const ordered = [...dagStages].sort((a, b) => a.stageIndex - b.stageIndex);
  const totalStages = ordered.length;
  return ordered.map((stage, idx) => {
    const totalTasks = Math.max(0, stage.totalTasks);
    const settledTasks =
      stage.status === 'completed'
        ? totalTasks
        : Math.min(totalTasks, Math.max(0, stage.settledTasks));
    const percent =
      totalTasks > 0
        ? Math.round((settledTasks / totalTasks) * 100)
        : stage.status === 'completed'
          ? 100
          : 0;
    return {
      stageIndex: stage.stageIndex,
      stageNumber: idx + 1,
      totalStages,
      label: formatStageKindsHeadline(stage.kinds),
      kinds: stage.kinds,
      status: stage.status,
      totalTasks,
      settledTasks,
      percent,
    };
  });
}

/**
 * Computes an EWMA-smoothed remaining-seconds estimate once at least 2 tasks have
 * settled, incorporating any explicit upstream throttler cooldown/pacing wait floor.
 */
export function computeSmoothedEtaSeconds(params: {
  startedAtMs: number;
  nowMs: number;
  settledTasks: number;
  totalTasks: number;
  maxBackpressureWaitMs?: number;
  previousEtaSeconds?: number | null;
}): number | null {
  const {
    startedAtMs,
    nowMs,
    settledTasks,
    totalTasks,
    maxBackpressureWaitMs = 0,
    previousEtaSeconds = null,
  } = params;

  if (totalTasks <= 0 || settledTasks >= totalTasks || settledTasks < 2) {
    return null;
  }
  const elapsedMs = Math.max(250, nowMs - startedAtMs);
  const remainingTasks = Math.max(0, totalTasks - settledTasks);
  const msPerTask = elapsedMs / settledTasks;
  const rawRemainingMs = Math.max(
    maxBackpressureWaitMs,
    remainingTasks * msPerTask,
  );
  const rawSeconds = Math.max(1, Math.ceil(rawRemainingMs / 1000));

  if (
    typeof previousEtaSeconds === 'number' &&
    Number.isFinite(previousEtaSeconds) &&
    previousEtaSeconds > 0
  ) {
    return Math.max(
      1,
      Math.round(previousEtaSeconds * 0.65 + rawSeconds * 0.35),
    );
  }
  return rawSeconds;
}

/** Formats an ETA in seconds into a compact human phrase (`"~12s left"`, `"~2m left"`). */
export function formatEtaShort(
  etaSeconds: number | null | undefined,
): string | null {
  if (
    typeof etaSeconds !== 'number' ||
    !Number.isFinite(etaSeconds) ||
    etaSeconds <= 0
  ) {
    return null;
  }
  if (etaSeconds < 60) {
    return `~${Math.max(1, Math.round(etaSeconds))}s left`;
  }
  const mins = Math.floor(etaSeconds / 60);
  const secs = Math.round(etaSeconds % 60);
  if (mins >= 10 || secs < 10) {
    return `~${mins}m left`;
  }
  return `~${mins}m ${secs}s left`;
}

/**
 * Produces a calm, reassuring explanation whenever provider throttlers signal
 * active pacing or HTTP 429 cooldown waits.
 */
export function formatBackpressureNotice(
  backpressure: readonly ProviderBackpressureSummary[] | undefined,
): FormattedBackpressureNotice | null {
  if (!backpressure || backpressure.length === 0) {
    return null;
  }

  const cooldownItems = backpressure.filter(
    item =>
      item.state === 'cooldown' &&
      Math.max(item.cooldownRemainingMs, item.estimatedWaitMs) >= 1000,
  );
  if (cooldownItems.length > 0) {
    const top = [...cooldownItems].sort(
      (a, b) =>
        Math.max(b.cooldownRemainingMs, b.estimatedWaitMs) -
        Math.max(a.cooldownRemainingMs, a.estimatedWaitMs),
    )[0];
    const waitMs = Math.max(top.cooldownRemainingMs, top.estimatedWaitMs);
    const waitSeconds = Math.max(1, Math.ceil(waitMs / 1000));
    const sourceName = formatEnrichmentProviderName(
      top.upstreamName || top.upstreamId || top.providerKind,
    );
    return {
      severity: 'cooldown',
      waitSeconds,
      headline: `${sourceName} is catching up — pausing ${waitSeconds}s, then continuing automatically`,
    };
  }

  const pacedItems = backpressure.filter(
    item => item.state === 'paced' && item.estimatedWaitMs >= 1200,
  );
  if (pacedItems.length > 0) {
    const top = [...pacedItems].sort(
      (a, b) => b.estimatedWaitMs - a.estimatedWaitMs,
    )[0];
    const waitSeconds = Math.max(1, Math.ceil(top.estimatedWaitMs / 1000));
    const sourceName = formatEnrichmentProviderName(
      top.upstreamName || top.upstreamId || top.providerKind,
    );
    return {
      severity: 'paced',
      waitSeconds,
      headline: `Fetching steadily from ${sourceName} (~${waitSeconds}s) so nothing gets skipped`,
    };
  }

  return null;
}
