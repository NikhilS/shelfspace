import type React from 'react';
import {RotateCcw, SlidersHorizontal} from 'lucide-react';
import {cn} from '../../lib/utils';
import {SearchInput} from '../ui/search-input';
import {
  VISUALIZER_STATUS_OPTIONS,
  type VisualizerStatusFilter,
} from './visualizerFilters';

export interface VisualizerDisplayGroup {
  id: string;
  label: string;
  icon?: React.ReactNode;
  control: React.ReactNode;
}

export interface VisualizerFilterDeckProps {
  title?: string;
  subtitle?: string;
  searchId?: string;
  searchQuery?: string;
  searchPlaceholder?: string;
  searchAriaLabel?: string;
  onSearchChange?: (query: string) => void;
  secondaryControl?: React.ReactNode;
  statusFilter?: VisualizerStatusFilter;
  statusCounts?: Partial<Record<VisualizerStatusFilter, number>>;
  statusAriaLabel?: string;
  onStatusFilterChange?: (status: VisualizerStatusFilter) => void;
  displayGroups?: readonly VisualizerDisplayGroup[];
  activeFilterCount?: number;
  onResetFilters?: () => void;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

/**
 * Shared Warm Archival Studio filter & display deck rendered below every
 * data visualization stage. Built with `@container` responsive layout and
 * touch-friendly targets so filters feel crisp and effortless on both 390px
 * phones and wide desktop displays.
 */
export function VisualizerFilterDeck({
  title = 'Filters & Display',
  subtitle,
  searchId,
  searchQuery = '',
  searchPlaceholder = 'Search books, authors, or genres...',
  searchAriaLabel,
  onSearchChange,
  secondaryControl,
  statusFilter = 'all',
  statusCounts,
  statusAriaLabel = 'Filter by reading status',
  onStatusFilterChange,
  displayGroups = [],
  activeFilterCount = 0,
  onResetFilters,
  headerActions,
  footer,
  className,
}: VisualizerFilterDeckProps) {
  const hasSearchRow = Boolean(onSearchChange || secondaryControl);
  const hasDisplayRow = displayGroups.length > 0;

  return (
    <div
      data-testid="visualizer-filter-deck"
      className={cn(
        '@container bg-surface-container-low border border-outline-variant/60 rounded-2xl p-3.5 sm:p-4 shadow-2xs flex flex-col gap-3.5',
        className,
      )}
    >
      {/* Deck Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-outline-variant/45">
        <div className="flex items-center sm:items-start gap-2.5 min-w-0 flex-1">
          <div className="w-8 h-8 rounded-xl bg-surface-container border border-outline-variant/55 flex items-center justify-center shrink-0 sm:mt-0.5">
            <SlidersHorizontal
              className="w-3.5 h-3.5 text-tertiary"
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="metadata-eyebrow text-on-surface">{title}</h2>
              {activeFilterCount > 0 && (
                <span
                  data-testid="visualizer-active-filter-count"
                  className="inline-flex items-center px-2 py-0.5 rounded-full bg-tertiary/12 border border-tertiary/30 text-[11px] font-mono tabular-nums font-semibold text-tertiary"
                >
                  {activeFilterCount} active
                </span>
              )}
            </div>
            {subtitle && (
              <p className="hidden sm:block text-xs font-sans text-on-surface-variant mt-0.5 leading-relaxed text-pretty">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {(activeFilterCount > 0 && onResetFilters) || headerActions ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeFilterCount > 0 && onResetFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                data-testid="visualizer-reset-filters-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[42px] rounded-xl border border-outline-variant/65 bg-surface hover:bg-surface-container text-xs font-sans font-semibold text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset all</span>
              </button>
            )}
            {headerActions}
          </div>
        ) : null}
      </div>

      {/* Row 1: Search Field + Optional Secondary Select (Genre / Theme) */}
      {hasSearchRow && (
        <div
          className={cn(
            'grid grid-cols-1 gap-2.5 sm:gap-3',
            secondaryControl ? '@2xl:grid-cols-12' : '',
          )}
        >
          {onSearchChange && (
            <div className={secondaryControl ? '@2xl:col-span-8' : 'w-full'}>
              <SearchInput
                id={searchId}
                value={searchQuery}
                onValueChange={onSearchChange}
                placeholder={searchPlaceholder}
                aria-label={searchAriaLabel ?? searchPlaceholder}
                inputClassName="h-10 [@media(pointer:coarse)]:min-h-[44px] bg-surface border-outline-variant/65 rounded-xl text-sm"
              />
            </div>
          )}

          {secondaryControl && (
            <div className="@2xl:col-span-4 min-w-0">{secondaryControl}</div>
          )}
        </div>
      )}

      {/* Row 2: Unified Reading Status Filter Strip */}
      {onStatusFilterChange && (
        <div className="flex flex-col @xl:flex-row @xl:items-center gap-2">
          <span className="text-[10px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant shrink-0">
            Reading status
          </span>
          <div
            role="group"
            aria-label={statusAriaLabel}
            className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar snap-x snap-proximity -mx-0.5 px-0.5 py-0.5 @xl:flex-wrap @xl:overflow-visible"
          >
            {VISUALIZER_STATUS_OPTIONS.map(option => {
              const isActive = statusFilter === option.value;
              const count = statusCounts?.[option.value];
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isActive}
                  title={
                    typeof count === 'number'
                      ? `${option.label} (${count})`
                      : option.label
                  }
                  onClick={() => onStatusFilterChange(option.value)}
                  className={cn(
                    'snap-start inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] [@media(pointer:coarse)]:min-h-[44px] rounded-xl text-xs font-sans font-medium whitespace-nowrap shrink-0 transition-colors border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                    isActive
                      ? 'bg-primary text-on-primary border-primary font-semibold shadow-2xs'
                      : 'bg-surface text-on-surface-variant border-outline-variant/60 hover:text-on-surface hover:bg-surface-container',
                  )}
                >
                  <span>{option.label}</span>
                  {typeof count === 'number' && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded-md leading-none',
                        isActive
                          ? 'bg-on-primary/18 text-on-primary'
                          : 'bg-surface-container text-on-surface-variant',
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Row 3: Labeled Display Controls (View Mode / Scope / Granularity / Color Lens) */}
      {hasDisplayRow && (
        <div className="pt-3 border-t border-outline-variant/45 flex flex-col gap-3 @2xl:flex-row @2xl:flex-wrap @2xl:items-end @2xl:justify-between">
          {displayGroups.map(group => (
            <div
              key={group.id}
              className="flex flex-col gap-1.5 min-w-0 max-w-full"
            >
              <span className="inline-flex items-center gap-1.5 text-[10px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant">
                {group.icon}
                <span>{group.label}</span>
              </span>
              <div className="min-w-0 max-w-full">{group.control}</div>
            </div>
          ))}
        </div>
      )}

      {/* Optional Footer (e.g., Constellation Color Lens Legend) */}
      {footer && (
        <div className="pt-2.5 border-t border-outline-variant/45">
          {footer}
        </div>
      )}
    </div>
  );
}
