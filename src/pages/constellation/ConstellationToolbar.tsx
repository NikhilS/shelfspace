import type React from 'react';
import {Palette, RefreshCw} from 'lucide-react';
import {Button} from '../../components/ui/button';
import {SearchInput} from '../../components/ui/search-input';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../../components/ui/segmented-control';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/ui/select';
import type {
  ClusterGeometry,
  ConstellationColorLens,
  ConstellationStatusFilter,
  LensLegendItem,
} from './types';

const COLOR_LENS_OPTIONS: ReadonlyArray<
  SegmentedControlOption<ConstellationColorLens>
> = [
  {value: 'themes', label: 'Themes'},
  {value: 'status', label: 'Status'},
  {value: 'genre', label: 'Genre'},
  {value: 'era', label: 'Era'},
];

const STATUS_OPTIONS: ReadonlyArray<{
  value: ConstellationStatusFilter;
  label: string;
}> = [
  {value: 'all', label: 'All Statuses'},
  {value: 'reading', label: 'Reading'},
  {value: 'finished', label: 'Finished'},
  {value: 'want_to_read', label: 'Want to Read'},
  {value: 'unread', label: 'Unread'},
];

interface ConstellationToolbarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  totalBooks: number;
  clustersGeometry: ClusterGeometry[];
  activeClusterId: number | null;
  colorLens: ConstellationColorLens;
  onColorLensChange: (lens: ConstellationColorLens) => void;
  statusFilter: ConstellationStatusFilter;
  onStatusFilterChange: (status: ConstellationStatusFilter) => void;
  lensLegend: LensLegendItem[];
  onResetView: () => void;
  onFocusCluster: (clusterId: number) => void;
  isReadingMode?: boolean;
  isOnline?: boolean;
  isRefreshing?: boolean;
  onRefreshMap?: () => void;
  readingScopeControls?: React.ReactNode;
}

export function ConstellationToolbar({
  searchQuery,
  onSearchChange,
  totalBooks,
  clustersGeometry,
  activeClusterId,
  colorLens,
  onColorLensChange,
  statusFilter,
  onStatusFilterChange,
  lensLegend,
  onResetView,
  onFocusCluster,
  isReadingMode = false,
  isOnline = true,
  isRefreshing = false,
  onRefreshMap,
  readingScopeControls,
}: ConstellationToolbarProps) {
  const selectValue =
    activeClusterId !== null ? String(activeClusterId) : 'all';

  return (
    <section
      aria-label="Constellation chart controls and filters"
      className="mt-2 bg-surface-container border border-outline-variant/60 rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5"
    >
      {/* Deck Header: Context Caption + Reading Scope / Refresh Map Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-outline-variant/45">
        <div className="min-w-0">
          <span className="metadata-eyebrow block">Controls &amp; Filters</span>
          <p className="text-xs font-sans text-on-surface-variant mt-0.5 leading-relaxed">
            {isReadingMode
              ? 'An open star chart of your reading life—books with kindred themes drift into loose constellations across the sky.'
              : 'An open star chart of your library—books with kindred themes drift into loose constellations across the sky.'}
          </p>
        </div>

        {(readingScopeControls || onRefreshMap) && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {readingScopeControls}
            {onRefreshMap && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRefreshMap}
                disabled={isRefreshing || !isOnline}
                title={!isOnline ? 'Unavailable while offline' : undefined}
                className="flex items-center gap-1.5 rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={isRefreshing ? 'animate-spin' : ''}
                />
                <span>Refresh Map</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Row 1: Color-By Lens Segmented Control & Reading Status Filter Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant shrink-0">
            <Palette className="w-3.5 h-3.5 text-tertiary" aria-hidden="true" />
            <span className="hidden sm:inline">Color by</span>
          </span>
          <SegmentedControl
            role="radiogroup"
            ariaLabel="Color constellation stars by"
            options={COLOR_LENS_OPTIONS}
            value={colorLens}
            onChange={onColorLensChange}
            layoutId="constellation-color-lens"
            size="sm"
          />
        </div>

        <div
          role="group"
          aria-label="Filter constellation by reading status"
          className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar"
        >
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
      </div>

      {/* Row 2: Search Input & Theme Quick-Jump Select */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2.5 border-t border-outline-variant/45">
        <div className="md:col-span-8">
          <SearchInput
            id="constellation-search"
            value={searchQuery}
            onValueChange={onSearchChange}
            placeholder="Search book title, author, genre, or theme..."
            aria-label="Search book title, author, genre, or theme"
            inputClassName="h-9 bg-surface border-outline-variant/60 rounded-lg text-xs sm:text-sm"
          />
        </div>

        <div className="md:col-span-4">
          <Select
            value={selectValue}
            onValueChange={val => {
              if (val === 'all') {
                onResetView();
              } else {
                const parsed = Number(val);
                if (Number.isInteger(parsed)) {
                  onFocusCluster(parsed);
                }
              }
            }}
          >
            <SelectTrigger
              id="constellation-theme-select"
              aria-label="Jump to reading theme"
              className="w-full bg-surface border border-outline-variant/60 rounded-lg px-3.5 py-2 text-xs sm:text-sm h-9 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Themes ({totalBooks})</SelectItem>
              {clustersGeometry.map(cluster => (
                <SelectItem
                  key={cluster.clusterId}
                  value={String(cluster.clusterId)}
                >
                  {cluster.name} ({cluster.pointIndices.length})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Contextual Color Legend when viewing Status / Genre / Era lens */}
      {colorLens !== 'themes' && lensLegend.length > 0 && (
        <div
          aria-label="Color lens legend"
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2 border-t border-outline-variant/45 text-[11px] font-sans text-on-surface-variant"
        >
          <span className="font-semibold uppercase tracking-wider text-[10px] text-on-surface-variant">
            Legend
          </span>
          {lensLegend.map(item => (
            <span
              key={item.id}
              className="inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{backgroundColor: item.color}}
              />
              <span className="text-on-surface font-medium">{item.label}</span>
              <span className="font-mono tabular-nums text-on-surface-variant">
                {item.count}
              </span>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
