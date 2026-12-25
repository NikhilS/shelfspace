import {Sparkles, Square, Play} from 'lucide-react';
import {m} from 'motion/react';
import {Button} from '@/components/ui/button';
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

    return (
      <m.div
        initial={{opacity: 0, y: -6}}
        animate={{opacity: 1, y: 0}}
        exit={{opacity: 0, y: -6}}
        transition={{duration: 0.22, ease: 'easeOut'}}
        className={`bento-card bg-surface-container-low px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 ${className}`}
        id={id}
        data-testid="bulk-enrichment-cta-banner"
      >
        <div className="flex items-center gap-3 min-w-0 w-full sm:w-auto">
          <div
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${accentIconBgClass}`}
          >
            <Sparkles className={`w-4 h-4 ${accentIconClass}`} />
          </div>
          <div className="min-w-0">
            <p className="font-serif text-sm font-semibold leading-snug text-on-surface">
              {resolvedTitle}
            </p>
            <p className="text-xs font-sans mt-0.5 text-on-surface-variant">
              {resolvedDescription}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto shrink-0 justify-end">
          {blockedByAiPlan ? (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-sans font-medium bg-surface-container text-on-surface-variant border border-outline-variant/50 whitespace-nowrap"
              data-testid="bulk-enrichment-requires-ai-plan"
              title="Requires AI Plan (Admin-enabled)"
            >
              <Sparkles className="w-3.5 h-3.5 text-on-surface-variant/70" />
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
              className="gap-1.5 h-8 px-3.5 text-xs font-sans font-semibold whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{resolvedButtonLabel}</span>
            </Button>
          )}
        </div>
      </m.div>
    );
  }

  const percentage =
    total > 0 ? (Math.min(completed + failed, total) / total) * 100 : 0;

  const progressBarClass =
    resolvedAccent === 'atlas'
      ? 'bg-atlas'
      : resolvedAccent === 'tertiary'
        ? 'bg-tertiary'
        : 'bg-primary';

  return (
    <m.div
      initial={{opacity: 0, y: -6}}
      animate={{opacity: 1, y: 0}}
      exit={{opacity: 0, y: -6}}
      transition={{duration: 0.22, ease: 'easeOut'}}
      className={`bento-card bg-surface-container-low px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 ${className}`}
      id={id}
      data-testid="bulk-enrichment-progress-banner"
    >
      <div className="flex items-center gap-3 min-w-0 w-full sm:w-auto">
        <div
          className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${accentIconBgClass}`}
        >
          <Sparkles className={`animate-pulse w-4 h-4 ${accentIconClass}`} />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <p className="font-serif text-sm font-semibold leading-snug text-on-surface">
              {title}
            </p>
            {activeWave && activeWave.totalWaves > 1 && (
              <span className="text-xs font-sans text-on-surface-variant tabular-nums">
                · Pass {activeWave.waveNumber} of {activeWave.totalWaves}:{' '}
                {formatBannerWaveLabel(activeWave.tier)}
              </span>
            )}
          </div>
          <p className="text-xs font-mono tabular-nums mt-0.5 text-on-surface-variant">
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
      <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto shrink-0 justify-between sm:justify-end">
        <div className="w-full sm:w-32 rounded-full h-1.5 overflow-hidden shrink-0 bg-surface-container-highest">
          <div
            className={`h-1.5 rounded-full transition-all duration-300 ${progressBarClass}`}
            style={{width: `${percentage}%`}}
          />
        </div>
        <EnrichmentNotifyButton />
        {canEdit && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            data-testid="bulk-enrichment-stop-btn"
            className="inline-flex items-center gap-1 text-xs font-sans font-semibold px-2.5 py-1 rounded-md border border-error/30 bg-error/10 hover:bg-error/15 text-error transition-colors cursor-pointer select-none"
            title="Stop ongoing enrichment"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            <span>{cancelLabel}</span>
          </button>
        )}
      </div>
    </m.div>
  );
}
