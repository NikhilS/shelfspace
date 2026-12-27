import {Sparkles, Square, Play} from 'lucide-react';
import {m} from 'motion/react';
import {Button} from '../ui/button';
import type {EnrichmentTier} from '../../constants/enrichment';
import type {ActiveEnrichmentWave} from '../../hooks/useBulkEnrichment';
import {EnrichmentNotifyButton} from './EnrichmentNotifyButton';

export interface BulkEnrichmentBannerProps {
  isBackfilling: boolean;
  completed: number;
  total: number;
  title: string;
  description: string;
  accent?: 'atlas' | 'tertiary' | 'primary';
  /** @deprecated Prefer `accent`. Retained for backward compatibility. */
  colorTheme?: 'teal' | 'indigo';
  className?: string;
  id?: string;
  inFlightCount?: number;
  failed?: number;
  activeWave?: ActiveEnrichmentWave | null;
  onCancel?: () => void;
  cancelLabel?: string;
  // Idle 2-state Action Banner CTA props
  missingCount?: number;
  totalBookCount?: number;
  missingLabel?: string;
  ctaTitle?: string;
  ctaDescription?: string;
  ctaButtonLabel?: string;
  canEdit?: boolean;
  hasAiPlan?: boolean;
  requiresAiPlan?: boolean;
  isOnline?: boolean;
  onStartEnrichment?: () => void;
}

function formatBannerWaveLabel(tier: EnrichmentTier): string {
  switch (tier) {
    case 'decision':
      return 'Quick pass';
    case 'catalog':
      return 'Catalog lookup';
    case 'generative':
      return 'AI pass';
    case 'embedding':
      return 'Indexing';
    default:
      return 'Enriching';
  }
}

export function BulkEnrichmentBanner({
  isBackfilling,
  completed,
  total,
  title,
  description,
  accent,
  colorTheme = 'teal',
  className = '',
  id = 'sync-progress-banner',
  inFlightCount,
  failed = 0,
  activeWave = null,
  onCancel,
  cancelLabel = 'Stop',
  missingCount = 0,
  totalBookCount,
  missingLabel = 'details',
  ctaTitle,
  ctaDescription,
  ctaButtonLabel,
  canEdit = true,
  hasAiPlan = true,
  requiresAiPlan = false,
  isOnline = true,
  onStartEnrichment,
}: BulkEnrichmentBannerProps) {
  const showActiveProgress = isBackfilling;
  const showIdleActionCta =
    !isBackfilling &&
    missingCount > 0 &&
    canEdit &&
    typeof onStartEnrichment === 'function';

  if (!showActiveProgress && !showIdleActionCta) {
    return null;
  }

  const resolvedAccent =
    accent ?? (colorTheme === 'teal' ? 'tertiary' : 'primary');
  const accentIconBgClass =
    resolvedAccent === 'atlas'
      ? 'bg-atlas/12 border-atlas/25'
      : resolvedAccent === 'tertiary'
        ? 'bg-tertiary/12 border-tertiary/25'
        : 'bg-primary/10 border-primary/25';
  const accentIconClass =
    resolvedAccent === 'atlas'
      ? 'text-atlas'
      : resolvedAccent === 'tertiary'
        ? 'text-tertiary'
        : 'text-primary';
  const progressBarClass =
    resolvedAccent === 'atlas'
      ? 'bg-atlas'
      : resolvedAccent === 'tertiary'
        ? 'bg-tertiary'
        : 'bg-primary';

  if (showIdleActionCta) {
    const blockedByAiPlan = requiresAiPlan && !hasAiPlan;
    const resolvedTitle =
      ctaTitle ||
      `${missingCount} ${missingCount === 1 ? 'book is' : 'books are'} missing ${missingLabel}`;
    const resolvedDescription =
      ctaDescription ||
      (blockedByAiPlan
        ? 'AI Plan access is required to analyze these books automatically.'
        : `Run background enrichment when you are ready to update ${missingCount === 1 ? 'this book' : `all ${missingCount} books`}.`);
    const resolvedButtonLabel =
      ctaButtonLabel || `Enrich ${missingCount} missing`;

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
      <m.div
        initial={{opacity: 0, y: -6}}
        animate={{opacity: 1, y: 0}}
        exit={{opacity: 0, y: -6}}
        transition={{duration: 0.22, ease: 'easeOut'}}
        className={`@container bg-surface-container-low rounded-2xl border border-outline-variant/60 shadow-2xs p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${className}`}
        id={id}
        data-testid="bulk-enrichment-cta-banner"
      >
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${accentIconBgClass}`}
          >
            <Sparkles
              className={`w-4 h-4 ${accentIconClass}`}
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
                <div
                  aria-hidden="true"
                  className="flex-1 h-1.5 rounded-full bg-surface-container-highest overflow-hidden"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
                    style={{width: `${mappedPct}%`}}
                  />
                </div>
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
              onClick={onStartEnrichment}
              data-testid="bulk-enrichment-start-btn"
              className="w-full sm:w-auto gap-1.5 min-h-[40px] sm:min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] px-4 rounded-xl text-xs font-sans font-semibold whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              <span>{resolvedButtonLabel}</span>
            </Button>
          )}
        </div>
      </m.div>
    );
  }

  const percentage =
    total > 0 ? (Math.min(completed + failed, total) / total) * 100 : 0;
  const roundedPct = Math.round(percentage);

  return (
    <m.div
      initial={{opacity: 0, y: -6}}
      animate={{opacity: 1, y: 0}}
      exit={{opacity: 0, y: -6}}
      transition={{duration: 0.22, ease: 'easeOut'}}
      className={`@container bg-surface-container-low rounded-2xl border border-outline-variant/60 shadow-2xs p-4 sm:px-5 sm:py-4 flex flex-col gap-3.5 ${className}`}
      id={id}
      data-testid="bulk-enrichment-progress-banner"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${accentIconBgClass}`}
          >
            <Sparkles
              className={`animate-pulse w-4 h-4 ${accentIconClass}`}
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className="font-display text-sm sm:text-[15px] font-semibold leading-snug text-on-surface">
                {title}
              </p>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-surface-container border border-outline-variant/50 text-[11px] font-mono tabular-nums font-semibold text-on-surface">
                {roundedPct}%
              </span>
              {activeWave && activeWave.totalWaves > 1 && (
                <span className="text-xs font-sans text-on-surface-variant tabular-nums">
                  · Pass {activeWave.waveNumber} of {activeWave.totalWaves}:{' '}
                  {formatBannerWaveLabel(activeWave.tier)}
                </span>
              )}
            </div>
            <p className="text-xs font-mono tabular-nums mt-1 text-on-surface-variant">
              {description} {completed} of {total} completed
              {failed > 0 && (
                <span className="ml-2 font-semibold text-error">
                  ({failed} unchanged)
                </span>
              )}
              {inFlightCount !== undefined && inFlightCount > 0 && isBackfilling
                ? ` (${inFlightCount} active)`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0 justify-between sm:justify-end">
          <EnrichmentNotifyButton className="min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] px-3 rounded-xl" />
          {canEdit && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              data-testid="bulk-enrichment-stop-btn"
              className="inline-flex items-center justify-center gap-1.5 text-xs font-sans font-semibold px-3 py-1.5 min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] rounded-xl border border-error/30 bg-error/10 hover:bg-error/15 text-error transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error/40"
              title="Stop ongoing enrichment"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              <span>{cancelLabel}</span>
            </button>
          )}
        </div>
      </div>

      <div className="w-full rounded-full h-2 overflow-hidden bg-surface-container-highest">
        <div
          className={`h-2 rounded-full transition-all duration-300 ${progressBarClass}`}
          style={{width: `${percentage}%`}}
        />
      </div>
    </m.div>
  );
}
