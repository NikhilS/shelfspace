import type {VisualizerEnrichmentState} from '../../hooks/useVisualizerData';
import {type EnrichmentAccent, EnrichmentStatusCard} from '../enrichment';

export interface VisualizerEnrichmentCardProps {
  enrichment: VisualizerEnrichmentState;
  title: string;
  description: string;
  missingLabel: string;
  ctaButtonLabel: string;
  accent?: EnrichmentAccent;
  requiresAiPlan?: boolean;
  className?: string;
  id?: string;
}

/**
 * Ergonomic shared wrapper connecting `VisualizerEnrichmentState` directly to
 * `EnrichmentStatusCard` (`variant="card"`) so every visualization page shares
 * the exact same coverage-aware missing-metadata CTA, DAG stage stepper, and live progress bar.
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
    <EnrichmentStatusCard
      variant="card"
      state={enrichment.liveState}
      title={title}
      description={description}
      accent={accent}
      className={className}
      id={id}
      missingCount={enrichment.missingCount}
      totalBookCount={enrichment.totalBookCount}
      missingLabel={missingLabel}
      ctaButtonLabel={ctaButtonLabel}
      canEdit={enrichment.canEdit}
      hasAiPlan={enrichment.hasAiPlan}
      requiresAiPlan={requiresAiPlan}
      isOnline={enrichment.isOnline}
      onStart={enrichment.start}
      onCancel={enrichment.cancel}
      onDismiss={enrichment.dismiss}
    />
  );
}
