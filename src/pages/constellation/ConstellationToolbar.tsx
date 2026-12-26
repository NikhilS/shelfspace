import {Layers, Palette} from 'lucide-react';
import {SearchInput} from '../../components/ui/search-input';
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '../../components/ui/segmented-control';
import type {
  ClusterGeometry,
  ConstellationColorLens,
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
  searchQuery: string;
  onSearchChange: (q: string) => void;
  totalVolumes: number;
  clustersGeometry: ClusterGeometry[];
  activeClusterId: number | null;
  selectedStarId: string | null;
  colorLens: ConstellationColorLens;
  onColorLensChange: (lens: ConstellationColorLens) => void;
  lensLegend: LensLegendItem[];
  isDrawerOpen: boolean;
  onToggleDrawer: () => void;
  onResetView: () => void;
  onFocusCluster: (clusterId: number) => void;
}

export function ConstellationToolbar({
  searchQuery,
  onSearchChange,
  totalVolumes,
  clustersGeometry,
  activeClusterId,
  selectedStarId,
  colorLens,
  onColorLensChange,
  lensLegend,
  isDrawerOpen,
  onToggleDrawer,
  onResetView,
  onFocusCluster,
}: ConstellationToolbarProps) {
  return (
    <div className="flex flex-col gap-2.5 bg-surface-container border border-outline-variant/60 rounded-xl p-3">
      {/* Row 1: Search, Color-By Lens, and Atlas Index Rail Toggle */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <SearchInput
          containerClassName="flex-1 lg:max-w-md"
          inputClassName="h-9 text-xs sm:text-sm bg-surface border-outline-variant/60 rounded-lg"
          value={searchQuery}
          onValueChange={onSearchChange}
          placeholder="Locate book by title, author, genre, or constellation..."
          aria-label="Locate book by title, author, genre, or constellation"
        />

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold uppercase tracking-wider text-on-surface-variant shrink-0">
              <Palette
                className="w-3.5 h-3.5 text-tertiary"
                aria-hidden="true"
              />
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

          <button
            type="button"
            onClick={onToggleDrawer}
            aria-expanded={isDrawerOpen}
            aria-label="Toggle Atlas Inspector Drawer"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors border cursor-pointer ${
              isDrawerOpen
                ? 'bg-surface-container-highest text-on-surface border-outline-variant'
                : 'bg-surface text-on-surface-variant border-outline-variant/60 hover:text-on-surface'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            <span>Atlas Index</span>
          </button>
        </div>
      </div>

      {/* Row 2: Quick Constellation Filter Strip (or Active Lens Legend) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 custom-scrollbar">
        <button
          type="button"
          onClick={onResetView}
          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors border cursor-pointer ${
            activeClusterId === null && !selectedStarId
              ? 'bg-primary text-on-primary border-primary'
              : 'bg-surface text-on-surface-variant border-outline-variant/50 hover:text-on-surface'
          }`}
        >
          All Constellations ({totalVolumes})
        </button>
        {clustersGeometry.map(cluster => {
          const isSelected = activeClusterId === cluster.clusterId;
          return (
            <button
              key={cluster.clusterId}
              type="button"
              onClick={() => onFocusCluster(cluster.clusterId)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors border cursor-pointer ${
                isSelected
                  ? 'bg-surface-container-highest text-on-surface border-primary/50 shadow-xs'
                  : 'bg-surface text-on-surface-variant border-outline-variant/50 hover:text-on-surface'
              }`}
            >
              <span
                aria-hidden="true"
                className="w-2.5 h-2.5 rounded-xs shrink-0"
                style={{backgroundColor: cluster.color}}
              />
              <span>{cluster.name}</span>
              <span className="font-mono tabular-nums text-[11px] opacity-70">
                {cluster.pointIndices.length}
              </span>
            </button>
          );
        })}
      </div>

      {colorLens !== 'themes' && lensLegend.length > 0 && (
        <div
          aria-label="Color lens legend"
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2 border-t border-outline-variant/45 text-[11px] font-sans text-on-surface-variant"
        >
          <span className="font-semibold uppercase tracking-wider text-[10px] text-on-surface-variant/80">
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
    </div>
  );
}
