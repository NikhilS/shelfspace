import {BookOpen, Compass, History} from 'lucide-react';
import {m} from 'motion/react';
import {SearchInput} from '../../components/ui/search-input';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../../components/ui/segmented-control';
import {EDITORIAL_EASE, usePrefersReducedMotion} from '../../lib/motion';
import {type Book} from '../../types';
import type {TimelineMode, TimelineStatusFilter} from './timelineMath';

export const TIMELINE_PRESET_TAB_PREFIX = 'timeline-preset';
export const TIMELINE_PRESET_PANEL_ID = 'timeline-preset-panel';

export const PRESETS = [
  {
    id: 'all',
    label: 'All-Time Focus',
    zoom: 1 as const,
    text: "A bird's-eye view of your entire collection across time.",
  },
  {
    id: 'bce',
    label: 'Ancient & BCE Era',
    zoom: 5 as const,
    yearLimit: 0,
    text: 'Focus on ancient history and BCE eras.',
  },
  {
    id: 'modern',
    label: 'Century Highlights',
    zoom: 20 as const,
    yearMin: 1800,
    text: 'Explore modern centuries (1800–Present) decade by decade.',
  },
];

const SCALE_OPTIONS: ReadonlyArray<SegmentedControlOption<'1' | '5' | '20'>> = [
  {value: '1', label: '500-Year Eras'},
  {value: '5', label: 'Centuries'},
  {value: '20', label: 'Decades'},
];

const MODE_OPTIONS: ReadonlyArray<SegmentedControlOption<TimelineMode>> = [
  {
    value: 'setting',
    label: 'Story Setting Era',
    icon: <History className="w-3.5 h-3.5" aria-hidden="true" />,
  },
  {
    value: 'published',
    label: 'Publication Year',
    icon: <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />,
  },
];

const STATUS_OPTIONS: ReadonlyArray<{
  value: TimelineStatusFilter;
  label: string;
}> = [
  {value: 'all', label: 'All Statuses'},
  {value: 'reading', label: 'Reading'},
  {value: 'finished', label: 'Finished'},
  {value: 'want_to_read', label: 'Want to Read'},
  {value: 'unread', label: 'Unread'},
];

export function formatYear(year: number): string {
  if (year < 0) {
    return `${Math.abs(year)} BCE`;
  }
  return `${year} CE`;
}

export interface TimelineCluster {
  key: number;
  label: string;
  books: Book[];
  minYear: number;
  maxYear: number;
  channelWidth: number;
  spanningBooks: Book[];
}

export interface TimelinePresetControlsProps {
  mode?: TimelineMode;
  selectedPreset: string;
  zoomLevel: 1 | 5 | 20;
  searchQuery?: string;
  statusFilter?: TimelineStatusFilter;
  onModeChange?: (mode: TimelineMode) => void;
  onPresetSelect: (presetId: string) => void;
  onZoomChange: (zoom: 1 | 5 | 20) => void;
  onSearchChange?: (query: string) => void;
  onStatusFilterChange?: (status: TimelineStatusFilter) => void;
}

export function TimelinePresetControls({
  mode = 'setting',
  selectedPreset,
  zoomLevel,
  searchQuery = '',
  statusFilter = 'all',
  onModeChange,
  onPresetSelect,
  onZoomChange,
  onSearchChange,
  onStatusFilterChange,
}: TimelinePresetControlsProps) {
  return (
    <div className="mb-5 bg-surface-container border border-outline-variant/60 rounded-2xl p-3 sm:p-3.5 flex flex-col gap-3">
      {/* Row 1: Primary Mode (Setting Era vs Publication Year) + Era Focus + Semantic Scale */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {onModeChange && (
            <SegmentedControl<TimelineMode>
              role="radiogroup"
              ariaLabel="Timeline chronology axis"
              layoutId="timeline-mode-pill"
              value={mode}
              onChange={onModeChange}
              options={MODE_OPTIONS}
            />
          )}

          <SegmentedControl<string>
            ariaLabel="Timeline era focus"
            tabPrefix={TIMELINE_PRESET_TAB_PREFIX}
            panelId={TIMELINE_PRESET_PANEL_ID}
            layoutId="timeline-preset-pill"
            value={selectedPreset}
            onChange={onPresetSelect}
            options={PRESETS.map(p => ({
              value: p.id,
              label: p.label,
              title: p.text,
            }))}
          />
        </div>

        <SegmentedControl<'1' | '5' | '20'>
          role="radiogroup"
          ariaLabel="Timeline grouping granularity"
          layoutId="timeline-scale-pill"
          value={String(zoomLevel) as '1' | '5' | '20'}
          onChange={val => {
            const z: 1 | 5 | 20 = val === '1' ? 1 : val === '5' ? 5 : 20;
            onZoomChange(z);
          }}
          options={SCALE_OPTIONS}
        />
      </div>

      {/* Row 2: Unified Search + Reading Status Lens (filters River AND Timeless Annex) */}
      {(onSearchChange || onStatusFilterChange) && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2.5 border-t border-outline-variant/45">
          {onSearchChange && (
            <SearchInput
              containerClassName="flex-1 sm:max-w-md"
              inputClassName="h-9 text-xs sm:text-sm bg-surface border-outline-variant/60 rounded-lg"
              value={searchQuery}
              onValueChange={onSearchChange}
              placeholder="Search era, title, author, or genre across the timeline..."
              aria-label="Search timeline by era, title, author, or genre"
            />
          )}

          {onStatusFilterChange && (
            <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar">
              {STATUS_OPTIONS.map(option => {
                const isActive = statusFilter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onStatusFilterChange(option.value)}
                    className={`px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-sans font-medium whitespace-nowrap shrink-0 transition-colors border cursor-pointer ${
                      isActive
                        ? 'bg-primary text-on-primary border-primary font-semibold'
                        : 'bg-surface text-on-surface-variant border-outline-variant/55 hover:text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface TimelineScrubberProps {
  clusters: TimelineCluster[];
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  maxClusterCount: number;
  onJumpToCluster: (clusterKey: number) => void;
  onHoverCluster: (clusterKey: number | null) => void;
}

export function TimelineScrubber({
  clusters,
  selectedClusterKey,
  hoveredClusterKey,
  maxClusterCount,
  onJumpToCluster,
  onHoverCluster,
}: TimelineScrubberProps) {
  const reducedMotion = usePrefersReducedMotion();

  if (clusters.length === 0) {
    return null;
  }

  return (
    <div
      className="mb-6 bento-card p-4"
      aria-label="Century scrubber navigation"
    >
      <div className="flex items-center justify-between gap-4 mb-2.5">
        <div className="flex items-center gap-2 text-xs font-sans font-semibold text-on-surface">
          <Compass className="w-3.5 h-3.5 text-tertiary shrink-0" />
          <span>Jump to Era</span>
          <span aria-hidden="true" className="text-outline-variant">
            ·
          </span>
          <span className="font-normal text-on-surface-variant">
            Select any era to jump along the timeline
          </span>
        </div>
        <span className="text-xs font-mono tabular-nums text-on-surface-variant hidden sm:inline">
          {formatYear(clusters[0].key)} →{' '}
          {formatYear(clusters[clusters.length - 1].key)}
        </span>
      </div>

      <div className="flex items-end gap-1.5 overflow-x-auto pb-1 pt-2 scrollbar-thin">
        {clusters.map((cluster, idx) => {
          const isSelected = selectedClusterKey === cluster.key;
          const isHovered = hoveredClusterKey === cluster.key;
          const heightRatio = Math.max(
            0.24,
            cluster.books.length / maxClusterCount,
          );
          const barHeightPx = Math.round(12 + heightRatio * 28);

          return (
            <button
              key={`scrubber-${cluster.key}`}
              type="button"
              onClick={() => onJumpToCluster(cluster.key)}
              onMouseEnter={() => onHoverCluster(cluster.key)}
              onMouseLeave={() => onHoverCluster(null)}
              className={`group flex-1 min-w-[78px] p-2 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-between gap-1.5 ${
                isSelected
                  ? 'bg-surface-container-high border-atlas ring-1 ring-atlas/25'
                  : isHovered
                    ? 'bg-surface-container border-atlas/45'
                    : 'bg-background/60 border-outline-variant/30 hover:border-atlas/40'
              }`}
              title={`${cluster.label} (${formatYear(cluster.key)}) — ${cluster.books.length} ${cluster.books.length === 1 ? 'book' : 'books'}`}
            >
              <div className="w-full h-10 flex items-end justify-between gap-2">
                <m.div
                  initial={reducedMotion ? false : {scaleY: 0}}
                  animate={{scaleY: 1}}
                  transition={
                    reducedMotion
                      ? {duration: 0}
                      : {
                          duration: 0.34,
                          delay: Math.min(0.28, idx * 0.02),
                          ease: EDITORIAL_EASE,
                        }
                  }
                  className={`w-2.5 rounded-t-sm origin-bottom transition-colors ${
                    isSelected ? 'bg-atlas' : 'bg-atlas/55 group-hover:bg-atlas'
                  }`}
                  style={{height: `${barHeightPx}px`}}
                />
                <span className="text-[11px] font-mono tabular-nums font-semibold text-on-surface-variant group-hover:text-on-surface">
                  {cluster.books.length}
                </span>
              </div>
              <div className="truncate w-full">
                <div className="text-[11px] font-mono tabular-nums font-semibold text-on-surface truncate">
                  {formatYear(cluster.key)}
                </div>
                <div className="text-[10px] font-sans text-on-surface-variant truncate">
                  {cluster.label}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
