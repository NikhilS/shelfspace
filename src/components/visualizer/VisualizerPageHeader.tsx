import type React from 'react';
import {SlidersHorizontal} from 'lucide-react';
import {BackToLibrary} from '../layout/BackToLibrary';
import {ReadingScopeToggle} from '../book/ReadingScopeToggle';

export interface VisualizerHeaderMetric {
  id: string;
  value: React.ReactNode;
  label: string;
  accent?: boolean;
}

export interface VisualizerPageHeaderProps {
  libraryId: string | undefined;
  isReadingMode: boolean;
  title: string;
  srDescription?: string;
  metrics?: readonly VisualizerHeaderMetric[];
  showMetrics?: boolean;
  includeWantToRead?: boolean;
  onToggleWantToRead?: (include: boolean) => void;
  readAndReadingCount?: number;
  wantToReadCount?: number;
  onJumpToFilters?: () => void;
  activeFilterCount?: number;
  isBackfilling?: boolean;
  missingCount?: number;
  canEditEnrichment?: boolean;
  className?: string;
}

/**
 * Shared single-strip archival page header for all exploratory visualizations
 * (World Map, Historical Timeline, Thematic Constellations) so the primary visual
 * stage leads immediately above the fold on both desktop and mobile viewports.
 */
export function VisualizerPageHeader({
  libraryId,
  isReadingMode,
  title,
  srDescription,
  metrics = [],
  showMetrics = true,
  includeWantToRead = false,
  onToggleWantToRead,
  readAndReadingCount = 0,
  wantToReadCount = 0,
  onJumpToFilters,
  activeFilterCount = 0,
  isBackfilling = false,
  missingCount = 0,
  canEditEnrichment = false,
  className = 'mb-2.5',
}: VisualizerPageHeaderProps) {
  const hasFiltersActive = activeFilterCount > 0;
  const showUnmappedCue =
    !isBackfilling &&
    !hasFiltersActive &&
    canEditEnrichment &&
    missingCount > 0;

  const filtersButtonLabel = isBackfilling
    ? 'Mapping…'
    : hasFiltersActive
      ? `Filters · ${activeFilterCount}`
      : showUnmappedCue
        ? `Filters · ${missingCount} unmapped`
        : 'Filters';

  return (
    <div
      className={`${className} flex flex-wrap items-center gap-x-2.5 gap-y-1.5 sm:gap-x-3`}
    >
      <div className="basis-full sm:basis-auto flex items-center gap-x-3">
        <BackToLibrary
          libraryId={libraryId}
          label={isReadingMode ? 'Back to Reading Room' : 'Back to Library'}
          className="mb-0"
        />
        <span
          aria-hidden="true"
          className="text-outline-variant hidden sm:inline"
        >
          ·
        </span>
      </div>

      <div className="min-w-0 flex-1 sm:flex-initial">
        <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-on-surface leading-tight text-balance truncate">
          {title}
        </h1>
        {srDescription && <span className="sr-only">{srDescription}</span>}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1.5 shrink-0 sm:ml-auto">
        {showMetrics && metrics.length > 0 && (
          <div className="hidden md:flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant font-sans">
            {metrics.map((metric, idx) => (
              <span key={metric.id} className="inline-flex items-center gap-2">
                {idx > 0 && (
                  <span aria-hidden="true" className="text-outline-variant">
                    ·
                  </span>
                )}
                <span>
                  <strong
                    className={`font-mono tabular-nums font-semibold ${
                      metric.accent ? 'text-tertiary' : 'text-on-surface'
                    }`}
                  >
                    {metric.value}
                  </strong>{' '}
                  {metric.label}
                </span>
              </span>
            ))}
          </div>
        )}

        {isReadingMode && onToggleWantToRead && (
          <ReadingScopeToggle
            readAndReadingCount={readAndReadingCount}
            wantToReadCount={wantToReadCount}
            includeWantToRead={includeWantToRead}
            onToggleWantToRead={onToggleWantToRead}
          />
        )}

        {onJumpToFilters && (
          <button
            type="button"
            onClick={onJumpToFilters}
            data-testid="visualizer-filters-jump-btn"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[40px] rounded-xl border text-xs font-sans font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              hasFiltersActive || isBackfilling
                ? 'bg-surface-container border-tertiary/60 text-tertiary font-semibold'
                : 'bg-surface border-outline-variant/65 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low'
            }`}
          >
            <SlidersHorizontal
              className={`w-3.5 h-3.5 shrink-0 ${isBackfilling ? 'animate-pulse' : ''}`}
              aria-hidden="true"
            />
            <span className="whitespace-nowrap">{filtersButtonLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
}
