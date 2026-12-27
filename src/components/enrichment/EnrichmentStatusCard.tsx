import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {Link, useInRouterContext} from 'react-router-dom';
import type {DagStageStepperItem} from '../../lib/enrichmentProgress';
import {formatStageKindsHeadline} from '../../lib/enrichmentProgress';
import {cn} from '../../lib/utils';
import type {
  BookLiveEnrichmentState,
  LibraryEnrichmentState,
} from '../../stores/enrichmentLiveStore';
import {Button} from '../ui/button';
import {EnrichmentNotifyButton} from './EnrichmentNotifyButton';

export type EnrichmentAccent = 'primary' | 'tertiary' | 'atlas';

export interface EnrichmentStatusCardProps {
  readonly variant: 'banner' | 'card' | 'workspace' | 'book';
  readonly state?: LibraryEnrichmentState;
  readonly bookState?: BookLiveEnrichmentState;
  readonly libraryId?: string;
  readonly accent?: EnrichmentAccent;
  readonly title?: string;
  readonly description?: string;
  readonly canEdit?: boolean;
  readonly hasAiPlan?: boolean;
  readonly requiresAiPlan?: boolean;
  readonly isOnline?: boolean;
  readonly missingCount?: number;
  readonly totalBookCount?: number;
  readonly missingLabel?: string;
  readonly ctaTitle?: string;
  readonly ctaDescription?: string;
  readonly ctaButtonLabel?: string;
  readonly onStart?: () => void;
  readonly onCancel?: () => void;
  readonly onDismiss?: () => void;
  readonly id?: string;
  readonly className?: string;
}

function getAccentClasses(accent: EnrichmentAccent) {
  if (accent === 'atlas') {
    return {
      iconBox: 'bg-atlas/12 border-atlas/25',
      iconText: 'text-atlas',
      progressAccent: 'atlas' as const,
    };
  }
  if (accent === 'tertiary') {
    return {
      iconBox: 'bg-tertiary/12 border-tertiary/25',
      iconText: 'text-tertiary',
      progressAccent: 'tertiary' as const,
    };
  }
  return {
    iconBox: 'bg-primary/10 border-primary/25',
    iconText: 'text-primary',
    progressAccent: 'primary' as const,
  };
}

function formatOutcomeSummaryLine(state: LibraryEnrichmentState): string {
  const {updatedBooks, checkedBooks, totalBooks} = state.metrics;
  const parts: string[] = [];
  if (updatedBooks > 0 || state.isRunning) {
    parts.push(`${updatedBooks} updated`);
  }
  if (checkedBooks > 0) {
    parts.push(`${checkedBooks} checked (none found)`);
  }
  const bookNoun = totalBooks === 1 ? 'book' : 'books';
  if (parts.length === 0) {
    return `${totalBooks} ${bookNoun}`;
  }
  return `${parts.join(' · ')} of ${totalBooks} ${bookNoun}`;
}

function DagStageStepper({
  stages,
  compact = false,
}: {
  readonly stages: readonly DagStageStepperItem[];
  readonly compact?: boolean;
}) {
  if (stages.length <= 1) {
    return null;
  }
  return (
    <ol
      aria-label="Update steps"
      data-testid="enrichment-dag-stepper"
      className={cn(
        'flex flex-nowrap overflow-x-auto hide-scrollbar sm:flex-wrap items-center gap-1.5 max-w-full',
        compact ? 'text-[11px]' : 'text-xs',
      )}
    >
      {stages.map((stage, index) => {
        const isDone = stage.status === 'completed';
        const isActive = stage.status === 'running';
        return (
          <li
            key={stage.stageIndex}
            className="inline-flex items-center gap-1.5 shrink-0"
          >
            <span
              className={cn(
                'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-sans transition-colors',
                isActive
                  ? 'bg-primary/10 border-primary/30 text-primary font-semibold'
                  : isDone
                    ? 'bg-success/10 border-success/25 text-success font-medium'
                    : 'bg-surface border-outline-variant/50 text-on-surface-variant',
              )}
            >
              {isDone ? (
                <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
              ) : isActive ? (
                <Loader2
                  className="w-3 h-3 animate-spin shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <span className="font-mono text-[10px] opacity-75">
                  {stage.stageNumber}
                </span>
              )}
              <span>{stage.label}</span>
            </span>
            {index < stages.length - 1 && (
              <span aria-hidden="true" className="text-outline-variant">
                →
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Unified shared enrichment progress, DAG stage stepper, backpressure telemetry,
 * and missing-metadata CTA component used across LibraryView (`banner`),
 * Visualizers (`card`), Shelf Care (`workspace`), and Book Details (`book`).
 */
export function EnrichmentStatusCard({
  variant,
  state,
  bookState,
  libraryId,
  accent = 'primary',
  title,
  description,
  canEdit = true,
  hasAiPlan = true,
  requiresAiPlan = false,
  isOnline = true,
  missingCount = 0,
  totalBookCount,
  missingLabel = 'details',
  ctaTitle,
  ctaDescription,
  ctaButtonLabel,
  onStart,
  onCancel,
  onDismiss,
  id,
  className,
}: EnrichmentStatusCardProps) {
  const inRouter = useInRouterContext();
  const accentTokens = getAccentClasses(accent);

  // 1. Single-book variant (`BookDetailsView`)
  if (variant === 'book') {
    const isBookLocked = Boolean(bookState?.locked);
    if (isBookLocked) {
      const activeSummary =
        bookState && bookState.activeKinds.length > 0
          ? formatStageKindsHeadline(bookState.activeKinds)
          : 'book details';
      return (
        <div
          role="status"
          aria-live="polite"
          data-testid="book-active-enrichment-banner"
          data-no-swipe="true"
          className={cn(
            'bento-card bg-surface-container-low px-4 py-3.5 flex flex-col gap-2.5',
            className,
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
                <Loader2
                  className="w-3.5 h-3.5 text-primary animate-spin"
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-sans font-semibold text-on-surface leading-snug">
                  Enriching {activeSummary}…
                </p>
                <p className="text-[11px] font-sans text-on-surface-variant">
                  {state?.backpressureNotice
                    ? state.backpressureNotice.headline
                    : 'New details appear here automatically as each step finishes.'}
                </p>
              </div>
            </div>
          </div>
          <progress
            max={100}
            aria-label={`Enriching ${activeSummary}`}
            data-accent={accentTokens.progressAccent}
            className="enrichment-progress-bar h-1.5"
          />
        </div>
      );
    }

    if (!canEdit || missingCount <= 0 || typeof onStart !== 'function') {
      return null;
    }

    return (
      <div
        id={id}
        data-testid="book-missing-details-banner"
        data-no-swipe="true"
        className={cn(
          'bento-card bg-surface-container-low px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3',
          className,
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-tertiary/12 border border-tertiary/25 flex items-center justify-center shrink-0">
            <Sparkles
              className="w-3.5 h-3.5 text-tertiary"
              aria-hidden="true"
            />
          </div>
          <p className="text-xs sm:text-sm font-sans text-on-surface-variant leading-snug">
            This book is missing{' '}
            <span className="font-medium text-on-surface">{missingLabel}</span>.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!isOnline}
          title={!isOnline ? 'Unavailable while offline' : undefined}
          onClick={onStart}
          data-testid="book-fetch-missing-details-btn"
          className="gap-1.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[44px] px-3 text-xs font-sans font-semibold shrink-0 cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-tertiary" aria-hidden="true" />
          <span>
            {ctaButtonLabel ||
              (hasAiPlan ? 'Fill Missing Details' : 'Find Details')}
          </span>
        </Button>
      </div>
    );
  }

  const isRunning = Boolean(state?.isRunning);
  const isTerminalVisible = Boolean(
    state && !state.isRunning && state.isVisible,
  );

  // 2. Idle CTA mode for `variant="card"` (Visualizers)
  if (!isRunning && !isTerminalVisible) {
    if (
      variant !== 'card' ||
      missingCount <= 0 ||
      !canEdit ||
      typeof onStart !== 'function'
    ) {
      return null;
    }

    const blockedByAiPlan = requiresAiPlan && !hasAiPlan;
    const resolvedTitle =
      ctaTitle ||
      `${missingCount} ${missingCount === 1 ? 'book is' : 'books are'} missing ${missingLabel}`;
    const resolvedDescription =
      ctaDescription ||
      (blockedByAiPlan
        ? 'An AI Plan is needed to fill in these details automatically.'
        : `Fill in missing ${missingLabel} in the background whenever you're ready.`);
    const resolvedButtonLabel =
      ctaButtonLabel || `Fill ${missingCount} missing`;

    const hasCoverageSummary =
      typeof totalBookCount === 'number' && totalBookCount > missingCount;
    const mappedBookCount = hasCoverageSummary
      ? Math.max(0, totalBookCount - missingCount)
      : 0;
    const mappedPct =
      hasCoverageSummary && totalBookCount > 0
        ? Math.round((mappedBookCount / totalBookCount) * 100)
        : 0;

    return (
      <div
        id={id || 'sync-progress-banner'}
        data-testid="bulk-enrichment-cta-banner"
        className={cn(
          '@container bg-surface-container-low rounded-2xl border border-outline-variant/60 shadow-2xs p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4',
          className,
        )}
      >
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <div
            className={cn(
              'w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5',
              accentTokens.iconBox,
            )}
          >
            <Sparkles
              className={cn('w-4 h-4', accentTokens.iconText)}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm sm:text-[15px] font-semibold leading-snug text-on-surface text-balance">
              {resolvedTitle}
            </p>
            <p className="text-xs font-sans mt-1 text-on-surface-variant leading-relaxed text-pretty">
              {resolvedDescription}
            </p>
            {hasCoverageSummary && (
              <div
                data-testid="bulk-enrichment-coverage"
                className="mt-2.5 flex items-center gap-2.5 max-w-xs"
              >
                <progress
                  max={100}
                  value={mappedPct}
                  aria-label={`${mappedPct}% of books mapped`}
                  data-accent={accentTokens.progressAccent}
                  className="enrichment-progress-bar h-1.5 flex-1"
                />
                <span className="text-[11px] font-mono tabular-nums text-on-surface-variant whitespace-nowrap">
                  {mappedBookCount}/{totalBookCount} mapped ({mappedPct}%)
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto shrink-0 sm:justify-end">
          {blockedByAiPlan ? (
            <span
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] rounded-xl text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/55 whitespace-nowrap"
              data-testid="bulk-enrichment-requires-ai-plan"
              title="Requires AI Plan (Admin-enabled)"
            >
              <Sparkles
                className="w-3.5 h-3.5 text-on-surface-variant/70"
                aria-hidden="true"
              />
              Requires AI Plan
            </span>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!isOnline}
              title={!isOnline ? 'Unavailable while offline' : undefined}
              onClick={onStart}
              data-testid="bulk-enrichment-start-btn"
              className="w-full sm:w-auto gap-1.5 min-h-[40px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] px-4 rounded-xl text-xs font-sans font-semibold whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span>{resolvedButtonLabel}</span>
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (!state) {
    return null;
  }

  const resolvedLibraryId = libraryId || state.libraryId;
  const isCompleted = state.status === 'completed';
  const isFailed = state.status === 'failed';
  const isCancelled = state.status === 'cancelled';

  const activeHeadline =
    title ||
    (isCompleted
      ? `Finished Enriching ${state.headlineLabel}`
      : isFailed
        ? `Could Not Complete ${state.headlineLabel}`
        : isCancelled
          ? `Stopped ${state.headlineLabel}`
          : `Enriching ${state.headlineLabel}`);

  const outcomeLine = formatOutcomeSummaryLine(state);
  const progressValue = state.metrics.isIndeterminate
    ? undefined
    : state.metrics.percent;
  const progressAccent = isCompleted ? 'success' : accentTokens.progressAccent;

  // 3. Compact shelf-top banner (`LibraryView`)
  if (variant === 'banner') {
    return (
      <div
        id={id}
        role="region"
        aria-label="Library update status"
        data-testid="active-library-enrichment-banner"
        className={cn(
          'w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-4',
          className,
        )}
      >
        <div className="rounded-xl bg-surface-container-low border border-outline-variant/55 px-4 py-3 flex flex-col gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div
              aria-live="polite"
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-sans"
            >
              <span className="inline-flex items-center gap-1.5 font-semibold text-on-surface">
                {isRunning ? (
                  <Loader2
                    className="w-3.5 h-3.5 text-primary animate-spin shrink-0"
                    aria-hidden="true"
                  />
                ) : isCompleted ? (
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-success shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="w-3.5 h-3.5 text-error shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>{activeHeadline}</span>
              </span>

              {isRunning && !state.metrics.isIndeterminate && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-surface-container border border-outline-variant/50 text-[11px] font-mono tabular-nums font-semibold text-on-surface">
                  {state.metrics.percent}%
                </span>
              )}

              {isRunning &&
                state.activeStage &&
                state.activeStage.totalStages > 1 && (
                  <>
                    <span aria-hidden="true" className="text-outline-variant">
                      ·
                    </span>
                    <span className="text-on-surface-variant tabular-nums">
                      Step {state.activeStage.stageNumber} of{' '}
                      {state.activeStage.totalStages}: {state.activeStage.label}
                    </span>
                  </>
                )}

              {state.metrics.totalBooks > 0 && (
                <>
                  <span aria-hidden="true" className="text-outline-variant">
                    ·
                  </span>
                  <span className="font-mono text-on-surface-variant tabular-nums">
                    {outcomeLine}
                  </span>
                </>
              )}

              {state.metrics.failedBooks > 0 && (
                <span className="font-mono text-error font-medium tabular-nums">
                  ({state.metrics.failedBooks} couldn&apos;t update)
                </span>
              )}

              {isRunning && state.etaText && (
                <>
                  <span aria-hidden="true" className="text-outline-variant">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-on-surface-variant tabular-nums">
                    <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {state.etaText}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto shrink-0">
              {isRunning && <EnrichmentNotifyButton />}
              {canEdit && resolvedLibraryId && inRouter && (
                <Link
                  to={`/library/${encodeURIComponent(resolvedLibraryId)}/shelf-care`}
                  className="inline-flex items-center gap-1.5 px-2.5 min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] rounded-lg text-xs font-sans font-medium text-on-surface-variant hover:text-on-surface hover:bg-surface transition-colors whitespace-nowrap"
                >
                  <Wand2 className="w-3 h-3" aria-hidden="true" />
                  <span>View in Shelf Care</span>
                </Link>
              )}
              {isRunning && canEdit && onCancel && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={state.isCancelling}
                  onClick={onCancel}
                  data-testid="bulk-enrichment-stop-btn"
                  className="min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] px-2.5 text-xs rounded-lg text-error border-error/30 hover:bg-error/10 gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Square
                    className="w-2.5 h-2.5 fill-current"
                    aria-hidden="true"
                  />
                  <span>{state.isCancelling ? 'Stopping…' : 'Stop'}</span>
                </Button>
              )}
              {!isRunning && onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label="Dismiss enrichment summary"
                  className="inline-flex items-center justify-center w-7 h-7 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {isRunning && state.backpressureNotice && (
            <p
              data-testid="enrichment-backpressure-notice"
              className="text-[11px] font-sans text-on-surface-variant flex items-center gap-1.5"
            >
              <Clock
                className="w-3 h-3 text-tertiary shrink-0"
                aria-hidden="true"
              />
              <span>{state.backpressureNotice.headline}</span>
            </p>
          )}

          <progress
            max={100}
            value={progressValue}
            aria-label={activeHeadline}
            data-accent={progressAccent}
            className="enrichment-progress-bar h-1.5"
          />
        </div>
      </div>
    );
  }

  // 4. `variant="card"` (Visualizers) & `variant="workspace"` (Shelf Care)
  return (
    <div
      id={id || 'sync-progress-banner'}
      role="region"
      aria-label={activeHeadline}
      data-testid={
        variant === 'workspace'
          ? 'enrichment-workspace-status-card'
          : 'bulk-enrichment-progress-banner'
      }
      className={cn(
        '@container flex flex-col gap-3',
        variant === 'card'
          ? 'bg-surface-container-low rounded-2xl border border-outline-variant/60 shadow-2xs p-4 sm:px-5 sm:py-4'
          : 'bg-surface-container px-4 py-3.5 sm:px-6 sm:py-4 border-b border-outline-variant/30',
        className,
      )}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          aria-live="polite"
          className="flex items-start gap-3.5 min-w-0 flex-1"
        >
          {variant === 'card' && (
            <div
              className={cn(
                'w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5',
                accentTokens.iconBox,
              )}
            >
              {isRunning ? (
                <Loader2
                  className={cn('w-4 h-4 animate-spin', accentTokens.iconText)}
                  aria-hidden="true"
                />
              ) : isCompleted ? (
                <CheckCircle2
                  className="w-4 h-4 text-success"
                  aria-hidden="true"
                />
              ) : (
                <AlertCircle
                  className="w-4 h-4 text-error"
                  aria-hidden="true"
                />
              )}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {variant === 'workspace' &&
                (isRunning ? (
                  <Loader2
                    className="w-4 h-4 text-primary animate-spin shrink-0"
                    aria-hidden="true"
                  />
                ) : isCompleted ? (
                  <CheckCircle2
                    className="w-4 h-4 text-success shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="w-4 h-4 text-error shrink-0"
                    aria-hidden="true"
                  />
                ))}
              <p className="font-display text-sm sm:text-[15px] font-semibold leading-snug text-on-surface">
                {activeHeadline}
              </p>
              {!state.metrics.isIndeterminate && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-surface-container border border-outline-variant/50 text-[11px] font-mono tabular-nums font-semibold text-on-surface">
                  {state.metrics.percent}%
                </span>
              )}
              {isRunning && state.etaText && (
                <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-on-surface-variant">
                  <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                  {state.etaText}
                </span>
              )}
            </div>

            <p className="text-xs font-mono tabular-nums mt-1 text-on-surface-variant">
              {description ? `${description} ` : ''}
              {outcomeLine}
              {state.metrics.failedBooks > 0 && (
                <span className="ml-2 font-semibold text-error">
                  ({state.metrics.failedBooks} couldn&apos;t update)
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0 justify-end">
          {isRunning && (
            <EnrichmentNotifyButton className="flex-1 sm:flex-initial justify-center min-h-[40px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] px-3 rounded-xl" />
          )}
          {isRunning && canEdit && onCancel && (
            <button
              type="button"
              disabled={state.isCancelling}
              onClick={onCancel}
              data-testid="bulk-enrichment-stop-btn"
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 text-xs font-sans font-semibold px-3 py-1.5 min-h-[40px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] rounded-xl border border-error/30 bg-error/10 hover:bg-error/15 text-error transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error/40 disabled:opacity-50"
              title="Stop ongoing enrichment"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              <span>{state.isCancelling ? 'Stopping…' : 'Stop'}</span>
            </button>
          )}
          {!isRunning && onDismiss && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onDismiss}
              className="w-full sm:w-auto min-h-[38px] sm:min-h-[34px] [@media(pointer:coarse)]:min-h-[44px] px-3 text-xs cursor-pointer"
            >
              Dismiss
            </Button>
          )}
        </div>
      </div>

      {state.stages.length > 1 && (
        <div className="flex flex-col gap-1">
          <DagStageStepper stages={state.stages} compact={variant === 'card'} />
          {isRunning && variant === 'workspace' && (
            <p className="text-[11px] font-sans text-on-surface-variant">
              Summaries run first when missing so places, eras, genres, and
              themes stay accurate.
            </p>
          )}
        </div>
      )}

      {isRunning && state.backpressureNotice && (
        <p
          data-testid="enrichment-backpressure-notice"
          className="text-xs font-sans text-on-surface-variant flex items-center gap-1.5"
        >
          <Clock
            className="w-3.5 h-3.5 text-tertiary shrink-0"
            aria-hidden="true"
          />
          <span>{state.backpressureNotice.headline}</span>
        </p>
      )}

      <progress
        max={100}
        value={progressValue}
        aria-label={activeHeadline}
        data-accent={progressAccent}
        className="enrichment-progress-bar h-2"
      />
    </div>
  );
}
