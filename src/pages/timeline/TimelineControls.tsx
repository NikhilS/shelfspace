import {useRef} from 'react';
import {BookOpen, Compass, History} from 'lucide-react';
import {SearchInput} from '../../components/ui/search-input';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../../components/ui/segmented-control';
import {type TimelineMode, type TimelineStatusFilter} from './timelineMath';
import {
  formatYear,
  type TimelineCluster,
  type TimelineFocusPreset,
  type TimelineGroupingScale,
  type ValleyEraNode,
} from './valleyTypes';

export {formatYear};
export type {TimelineCluster, TimelineFocusPreset, TimelineGroupingScale};

export const TIMELINE_PRESET_TAB_PREFIX = 'timeline-preset';
export const TIMELINE_PRESET_PANEL_ID = 'timeline-preset-panel';

export interface TimelinePresetOption {
  id: TimelineFocusPreset;
  label: string;
  text: string;
}

export const PRESETS: readonly TimelinePresetOption[] = [
  {
    id: 'all',
    label: 'All History',
    text: 'Meander through your entire collection from Antiquity to the present.',
  },
  {
    id: 'bce',
    label: 'Ancient & BCE',
    text: 'Focus on works set in Antiquity and the ancient world.',
  },
  {
    id: 'modern',
    label: 'Modern Decades',
    text: 'Explore the 19th through 21st centuries decade by decade.',
  },
];

const GROUPING_OPTIONS: ReadonlyArray<
  SegmentedControlOption<TimelineGroupingScale>
> = [
  {value: 'adaptive', label: 'Organic Eras'},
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

export interface TimelinePresetControlsProps {
  mode?: TimelineMode;
  selectedPreset: string;
  groupingScale?: TimelineGroupingScale;
  zoomLevel?: 1 | 5 | 20;
  searchQuery?: string;
  statusFilter?: TimelineStatusFilter;
  className?: string;
  onModeChange?: (mode: TimelineMode) => void;
  onPresetSelect: (presetId: string) => void;
  onGroupingChange?: (scale: TimelineGroupingScale) => void;
  onZoomChange?: (zoom: 1 | 5 | 20) => void;
  onSearchChange?: (query: string) => void;
  onStatusFilterChange?: (status: TimelineStatusFilter) => void;
}

export function TimelinePresetControls({
  mode = 'setting',
  selectedPreset,
  groupingScale,
  zoomLevel,
  searchQuery = '',
  statusFilter = 'all',
  className = 'mb-3',
  onModeChange,
  onPresetSelect,
  onGroupingChange,
  onZoomChange,
  onSearchChange,
  onStatusFilterChange,
}: TimelinePresetControlsProps) {
  const activeScale: TimelineGroupingScale =
    groupingScale ??
    (zoomLevel === 5 ? '5' : zoomLevel === 20 ? '20' : 'adaptive');

  const handleScaleChange = (nextScale: TimelineGroupingScale) => {
    if (onGroupingChange) {
      onGroupingChange(nextScale);
      return;
    }
    if (onZoomChange) {
      const mapped: 1 | 5 | 20 =
        nextScale === '5' ? 5 : nextScale === '20' ? 20 : 1;
      onZoomChange(mapped);
    }
  };

  return (
    <div
      className={`${className} bg-surface-container border border-outline-variant/60 rounded-2xl p-2.5 sm:p-3 flex flex-col gap-2.5`}
    >
      {/* Row 1: Chronology Axis + Era Focus + Grouping Granularity */}
      <div className="flex flex-wrap items-center justify-between gap-2">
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

        <SegmentedControl<TimelineGroupingScale>
          role="radiogroup"
          ariaLabel="Timeline grouping granularity"
          layoutId="timeline-scale-pill"
          value={activeScale}
          onChange={handleScaleChange}
          options={GROUPING_OPTIONS}
        />
      </div>

      {/* Row 2: Unified Search + Reading Status Lens */}
      {(onSearchChange || onStatusFilterChange) && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-outline-variant/45">
          {onSearchChange && (
            <SearchInput
              containerClassName="flex-1 sm:max-w-md"
              inputClassName="h-8 text-xs sm:text-sm bg-surface border-outline-variant/60 rounded-lg"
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
                    className={`px-2.5 py-1 min-h-[32px] rounded-lg text-xs font-sans font-medium whitespace-nowrap shrink-0 transition-colors border cursor-pointer ${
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
  eraNodes: readonly ValleyEraNode[];
  selectedClusterKey: number | null;
  focalEraKey?: number | null;
  hoveredClusterKey: number | null;
  cameraProgress: number;
  cameraZoom: number;
  onJumpToCluster: (clusterKey: number) => void;
  onScrubProgress: (progress: number, immediate?: boolean) => void;
  onHoverCluster: (clusterKey: number | null) => void;
}

export function TimelineScrubber({
  eraNodes,
  selectedClusterKey,
  focalEraKey = null,
  hoveredClusterKey,
  cameraProgress,
  cameraZoom,
  onJumpToCluster,
  onScrubProgress,
  onHoverCluster,
}: TimelineScrubberProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);

  if (eraNodes.length === 0) {
    return null;
  }

  const maxBooks = Math.max(1, ...eraNodes.map(n => n.cluster.books.length));
  const firstNode = eraNodes[0];
  const lastNode = eraNodes[eraNodes.length - 1];
  const sMin = firstNode.s;
  const sMax = lastNode.s;
  const sSpan = Math.max(1e-5, sMax - sMin);

  const focalNode =
    eraNodes.find(n => n.cluster.key === (selectedClusterKey ?? focalEraKey)) ??
    firstNode;

  const toTrackPct = (s: number): number => {
    if (eraNodes.length === 1) {
      return 50;
    }
    return Math.max(2, Math.min(98, 2 + ((s - sMin) / sSpan) * 96));
  };

  const resolveProgressFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) {
      return cameraProgress;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) {
      return cameraProgress;
    }
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return eraNodes.length === 1 ? sMin : sMin + frac * sSpan;
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isScrubbingRef.current = true;
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in tests
      }
    }
    onScrubProgress(resolveProgressFromClientX(e.clientX), false);
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingRef.current) {
      return;
    }
    onScrubProgress(resolveProgressFromClientX(e.clientX), true);
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    isScrubbingRef.current = false;
    if (
      typeof e.currentTarget.hasPointerCapture === 'function' &&
      e.currentTarget.hasPointerCapture(e.pointerId)
    ) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const normalizedProgress =
    eraNodes.length === 1
      ? 0.5
      : Math.max(0, Math.min(1, (cameraProgress - sMin) / sSpan));
  const windowFraction = Math.max(
    0.07,
    Math.min(0.36, 0.22 / Math.max(0.7, cameraZoom)),
  );
  const windowLeftPct = Math.max(
    0,
    Math.min(
      100 - windowFraction * 100,
      (normalizedProgress - windowFraction * 0.5) * 100,
    ),
  );

  const profilePoints = eraNodes.map(node => {
    const xPct = toTrackPct(node.s);
    const densityH = 6 + (node.cluster.books.length / maxBooks) * 19;
    return {x: xPct, y: 29 - densityH};
  });

  const silhouettePath =
    profilePoints.length === 1
      ? `M 0 28 Q 50 ${profilePoints[0].y.toFixed(1)} 100 28 L 100 32 L 0 32 Z`
      : (() => {
          let d = `M 0 28 L ${profilePoints[0].x.toFixed(1)} ${profilePoints[0].y.toFixed(1)}`;
          for (let i = 1; i < profilePoints.length; i++) {
            const prev = profilePoints[i - 1];
            const curr = profilePoints[i];
            const cx = ((prev.x + curr.x) * 0.5).toFixed(1);
            d += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
          }
          d += ' L 100 28 L 100 32 L 0 32 Z';
          return d;
        })();

  return (
    <div
      data-testid="timeline-pinned-scrubber"
      className="sticky top-[52px] sm:top-16 z-20 mb-3.5 bg-background/92 backdrop-blur-md border border-outline-variant/65 rounded-2xl px-3.5 py-2 shadow-xs"
      aria-label="Chronological valley profile scrubber"
    >
      <div className="flex items-center justify-between gap-3 mb-1.5">
        <div className="flex items-center gap-2 min-w-0 text-xs font-sans font-semibold text-on-surface">
          <Compass
            className="w-3.5 h-3.5 text-tertiary shrink-0"
            aria-hidden="true"
          />
          <span className="shrink-0">Valley Profile</span>
          <span aria-hidden="true" className="text-outline-variant shrink-0">
            ·
          </span>
          <span className="font-medium text-tertiary truncate">
            {focalNode.cluster.label}
          </span>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-on-surface-variant shrink-0">
          {formatYear(firstNode.cluster.minYear)} →{' '}
          {formatYear(lastNode.cluster.maxYear)}
        </span>
      </div>

      {/* Edward Tufte Continuous Sparkline + Baseline Rug-Plot Scrubber */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Glide along historical valley"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(normalizedProgress * 100)}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerUp}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            onScrubProgress(Math.max(sMin, cameraProgress - sSpan * 0.08));
          } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            onScrubProgress(Math.min(sMax, cameraProgress + sSpan * 0.08));
          }
        }}
        className="relative h-8 w-full rounded-xl bg-surface-container-low/85 border border-outline-variant/50 overflow-hidden cursor-ew-resize touch-none mb-1.5"
      >
        <svg
          viewBox="0 0 100 32"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        >
          {/* Baseline hairline */}
          <line
            x1="0"
            y1="28.5"
            x2="100"
            y2="28.5"
            className="stroke-outline-variant/60"
            strokeWidth="0.6"
            vectorEffect="non-scaling-stroke"
          />

          {/* Continuous Volume Sparkline */}
          <path
            d={silhouettePath}
            className="fill-atlas/20 stroke-atlas/60"
            strokeWidth="0.9"
            vectorEffect="non-scaling-stroke"
          />

          {/* Tufte Rug Plot Ticks (crisp 1px bars scaling effortlessly from 3 to 100+ eras) */}
          {eraNodes.map(node => {
            const xPct = toTrackPct(node.s);
            const tickRatio = Math.sqrt(node.cluster.books.length / maxBooks);
            const tickTopY = 28 - Math.max(3.5, tickRatio * 14);
            const isSelected = selectedClusterKey === node.cluster.key;
            const isFocal = focalEraKey === node.cluster.key;
            const isHovered = hoveredClusterKey === node.cluster.key;
            const isHighlighted = isSelected || isFocal || isHovered;
            return (
              <line
                key={`rug-${node.cluster.key}`}
                x1={xPct}
                y1={isHighlighted ? 5 : tickTopY}
                x2={xPct}
                y2="28.5"
                className={
                  isHighlighted ? 'stroke-tertiary' : 'stroke-on-surface/40'
                }
                strokeWidth={isSelected ? '2' : isHighlighted ? '1.5' : '1'}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>

        {/* Live Scroll Viewport Window Indicator */}
        <div
          aria-hidden="true"
          style={{
            left: `${windowLeftPct}%`,
            width: `${windowFraction * 100}%`,
          }}
          className="absolute inset-y-0.5 rounded-lg bg-tertiary/14 border border-tertiary/55 pointer-events-none transition-[left,width] duration-75"
        />
      </div>

      {/* Compact Single-Row Era Quick-Jump Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar">
        {eraNodes.map(node => {
          const {cluster} = node;
          const isSelected = selectedClusterKey === cluster.key;
          const isFocal = focalEraKey === cluster.key;
          const isHovered = hoveredClusterKey === cluster.key;
          const bookNoun = cluster.books.length === 1 ? 'book' : 'books';

          return (
            <button
              key={`scrubber-${cluster.key}`}
              type="button"
              onClick={() => onJumpToCluster(cluster.key)}
              onMouseEnter={() => onHoverCluster(cluster.key)}
              onMouseLeave={() => onHoverCluster(null)}
              className={`shrink-0 h-7 px-2.5 rounded-lg border text-left transition-all cursor-pointer flex items-center gap-1.5 ${
                isSelected
                  ? 'bg-surface-container-high border-tertiary ring-1 ring-tertiary/20'
                  : isFocal || isHovered
                    ? 'bg-surface-container border-tertiary/50'
                    : 'bg-surface/75 border-outline-variant/45 hover:border-outline-variant'
              }`}
              title={`${cluster.label} (${formatYear(cluster.minYear)}) — ${cluster.books.length} ${bookNoun}`}
            >
              <span
                className={`text-[11px] font-mono tabular-nums font-semibold ${
                  isSelected || isFocal ? 'text-tertiary' : 'text-on-surface'
                }`}
              >
                {formatYear(cluster.minYear)}
              </span>
              <span className="text-[11px] font-sans text-on-surface-variant max-w-[132px] truncate">
                {cluster.label}
              </span>
              <span className="text-[10px] font-mono tabular-nums text-on-surface-variant/80">
                {cluster.books.length}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
