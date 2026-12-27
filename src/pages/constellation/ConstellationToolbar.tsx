import {useMemo} from 'react';
import type React from 'react';
import {Palette, RefreshCw} from 'lucide-react';
import {Button} from '../../components/ui/button';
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
import {
  VisualizerFilterDeck,
  type VisualizerDisplayGroup,
} from '../../components/visualizer/VisualizerFilterDeck';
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

interface ConstellationToolbarProps {
  id?: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  totalBooks: number;
  clustersGeometry: ClusterGeometry[];
  activeClusterId: number | null;
  colorLens: ConstellationColorLens;
  onColorLensChange: (lens: ConstellationColorLens) => void;
  statusFilter: ConstellationStatusFilter;
  statusCounts?: Partial<Record<ConstellationStatusFilter, number>>;
  onStatusFilterChange: (status: ConstellationStatusFilter) => void;
  activeFilterCount?: number;
  onResetFilters?: () => void;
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
  id,
  searchQuery,
  onSearchChange,
  totalBooks,
  clustersGeometry,
  activeClusterId,
  colorLens,
  onColorLensChange,
  statusFilter,
  statusCounts,
  onStatusFilterChange,
  activeFilterCount = 0,
  onResetFilters,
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

  const displayGroups = useMemo<VisualizerDisplayGroup[]>(
    () => [
      {
        id: 'constellation-color-lens',
        label: 'Color by',
        icon: (
          <Palette className="w-3.5 h-3.5 text-tertiary" aria-hidden="true" />
        ),
        control: (
          <SegmentedControl
            role="radiogroup"
            ariaLabel="Color constellation stars by"
            options={COLOR_LENS_OPTIONS}
            value={colorLens}
            onChange={onColorLensChange}
            layoutId="constellation-color-lens"
            size="sm"
          />
        ),
      },
    ],
    [colorLens, onColorLensChange],
  );

  const headerActions =
    readingScopeControls || onRefreshMap ? (
      <>
        {readingScopeControls}
        {onRefreshMap && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefreshMap}
            disabled={isRefreshing || !isOnline}
            title={!isOnline ? 'Unavailable while offline' : undefined}
            className="flex items-center gap-1.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[42px] rounded-xl whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              className={isRefreshing ? 'animate-spin' : ''}
            />
            <span>Refresh Map</span>
          </Button>
        )}
      </>
    ) : undefined;

  const legendFooter =
    colorLens !== 'themes' && lensLegend.length > 0 ? (
      <div
        aria-label="Color lens legend"
        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] font-sans text-on-surface-variant"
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
    ) : undefined;

  return (
    <section
      id={id}
      aria-label="Constellation chart controls and filters"
      className="mt-2 scroll-mt-24"
    >
      <VisualizerFilterDeck
        title="Filters & Sky Display"
        subtitle={
          isReadingMode
            ? 'An open star chart of your reading life—books with kindred themes drift into loose constellations across the sky.'
            : 'An open star chart of your library—books with kindred themes drift into loose constellations across the sky.'
        }
        searchId="constellation-search"
        searchQuery={searchQuery}
        searchPlaceholder="Search book title, author, genre, or theme..."
        searchAriaLabel="Search book title, author, genre, or theme"
        onSearchChange={onSearchChange}
        secondaryControl={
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
              className="w-full bg-surface border border-outline-variant/65 rounded-xl px-3.5 py-2 text-sm h-10 [@media(pointer:coarse)]:min-h-[44px] focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition"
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
        }
        statusFilter={statusFilter}
        statusCounts={statusCounts}
        statusAriaLabel="Filter constellation by reading status"
        onStatusFilterChange={onStatusFilterChange}
        displayGroups={displayGroups}
        activeFilterCount={activeFilterCount}
        onResetFilters={onResetFilters}
        headerActions={headerActions}
        footer={legendFooter}
      />
    </section>
  );
}
