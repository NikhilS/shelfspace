import type React from 'react';
import {cn} from '../../lib/utils';

export interface VisualizerControlsSectionProps {
  id: string;
  ariaLabel: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Standardized below-the-visual controls & enrichment section shared across
 * World Map, Historical Timeline, and Thematic Constellations.
 */
export function VisualizerControlsSection({
  id,
  ariaLabel,
  children,
  className,
}: VisualizerControlsSectionProps) {
  return (
    <section
      id={id}
      aria-label={ariaLabel}
      className={cn('mt-5 sm:mt-6 space-y-3.5 scroll-mt-24', className)}
    >
      {children}
    </section>
  );
}
