import {type VisualizerEnrichmentState} from '../../hooks/useVisualizerData';
import {BulkEnrichmentBanner} from '../import/BulkEnrichmentBanner';

export interface VisualizerEnrichmentCardProps {
  enrichment: VisualizerEnrichmentState;
  title: string;
  description: string;
  missingLabel: string;
  ctaButtonLabel: string;
  accent?: 'atlas' | 'tertiary' | 'primary';
  requiresAiPlan?: boolean;
  className?: string;
  id?: string;
}

/**
 * Ergonomic shared wrapper connecting `VisualizerEnrichmentState` directly to
 * `BulkEnrichmentBanner` so every visualization page shares the exact same
 * coverage-aware missing-metadata CTA and live progress bar.
 */
export function VisualizerEnrichmentCard({
  enrichment,
  title,
  description,
  missingLabel,
  ctaButtonLabel,
  accent = 'primary',
  requiresAiPlan = true,
  className = 'mb-0',
  id,
}: VisualizerEnrichmentCardProps) {
  return (
    <BulkEnrichmentBanner
      isBackfilling={enrichment.isBackfilling}
      completed={enrichment.progress.completed}
      failed={enrichment.progress.failed}
      total={enrichment.progress.total}
      activeWave={enrichment.activeWave}
      title={title}
      description={description}
      accent={accent}
      className={className}
      id={id}
      inFlightCount={enrichment.inFlightCount}
      missingCount={enrichment.missingCount}
      totalBookCount={enrichment.totalBookCount}
      missingLabel={missingLabel}
      ctaButtonLabel={ctaButtonLabel}
      canEdit={enrichment.canEdit}
      hasAiPlan={enrichment.hasAiPlan}
      requiresAiPlan={requiresAiPlan}
      isOnline={enrichment.isOnline}
      onStartEnrichment={enrichment.start}
      onCancel={enrichment.cancel}
    />
  );
}
