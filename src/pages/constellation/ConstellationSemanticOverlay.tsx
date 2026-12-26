import type React from 'react';
import {useMemo} from 'react';
import {Maximize2, ZoomIn, ZoomOut} from 'lucide-react';
import {ArchivalCoverImage} from '../../components/book/ArchivalCoverImage';
import type {ScatterPoint} from '../../hooks/useConstellationData';
import type {Point2D} from '../../lib/clustering';
import {
  type ClusterGeometry,
  type ConstellationColorLens,
  type SemanticLodWeights,
  resolveStarLensColor,
} from './types';

interface PlacedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(placed: readonly PlacedRect[], r: PlacedRect): boolean {
  return placed.some(
    b => r.x1 < b.x2 && r.x2 > b.x1 && r.y1 < b.y2 && r.y2 > b.y1,
  );
}

export interface ConstellationSemanticOverlayProps {
  plotData: ScatterPoint[];
  clustersGeometry: ClusterGeometry[];
  clusterNames: Record<number, string>;
  cameraSnapshot: {x: number; y: number; zoom: number};
  viewportSize: {width: number; height: number};
  lodWeights: SemanticLodWeights;
  isDark: boolean;
  colorLens: ConstellationColorLens;
  genreIndexMap: Map<string, number>;
  overlayTransformRef?: React.RefObject<HTMLDivElement | null>;
  selectedStarId: string | null;
  selectedStar: ScatterPoint | null;
  hoveredStarId: string | null;
  hoveredStar: ScatterPoint | null;
  activeClusterId: number | null;
  matchingStarIds: Set<string> | null;
  statusMatchedIds: Set<string> | null;
  worldToScreen: (
    wx: number,
    wy: number,
    cam: {x: number; y: number; zoom: number},
    width: number,
    height: number,
  ) => Point2D;
  onFocusCluster: (clusterId: number) => void;
  onFocusStar: (star: ScatterPoint) => void;
}

export function ConstellationSemanticOverlay({
  plotData,
  clustersGeometry,
  clusterNames,
  cameraSnapshot,
  viewportSize,
  lodWeights,
  isDark,
  colorLens,
  genreIndexMap,
  overlayTransformRef,
  selectedStarId,
  selectedStar,
  hoveredStarId,
  hoveredStar,
  activeClusterId,
  matchingStarIds,
  statusMatchedIds,
  worldToScreen,
  onFocusCluster,
  onFocusStar,
}: ConstellationSemanticOverlayProps) {
  const focusedClusterId =
    activeClusterId !== null
      ? activeClusterId
      : selectedStar
        ? selectedStar.clusterId
        : null;

  const selectedNeighborMap = useMemo(() => {
    const map = new Map<string, number>();
    if (selectedStar) {
      for (const nb of selectedStar.neighbors) {
        map.set(nb.bookId, nb.similarity);
      }
    }
    return map;
  }, [selectedStar]);

  // Unboxed editorial cartographic cluster titles anchored in low-density sky pockets
  const visibleClusterLabels = useMemo(() => {
    if (lodWeights.bannerOpacity <= 0.04) {
      return [];
    }
    const placed: PlacedRect[] = [];
    const labels: Array<{
      cluster: ClusterGeometry;
      x: number;
      y: number;
      isFocused: boolean;
      opacity: number;
      displayCount: number;
    }> = [];

    const ordered = [...clustersGeometry].sort((a, b) => {
      if (a.clusterId === focusedClusterId) {
        return -1;
      }
      if (b.clusterId === focusedClusterId) {
        return 1;
      }
      return b.pointIndices.length - a.pointIndices.length;
    });

    for (const cluster of ordered) {
      const anchor = cluster.labelAnchor ?? cluster.centroid;
      const basePt = worldToScreen(
        anchor.x,
        anchor.y,
        cameraSnapshot,
        viewportSize.width,
        viewportSize.height,
      );
      if (
        basePt.x < 36 ||
        basePt.x > viewportSize.width - 36 ||
        basePt.y < 24 ||
        basePt.y > viewportSize.height - 44
      ) {
        continue;
      }

      const estHalfW = Math.max(54, cluster.name.length * 4.3 + 22);
      const isFocused = focusedClusterId === cluster.clusterId;
      const minClampedX = Math.min(viewportSize.width * 0.5, estHalfW + 14);
      const maxClampedX = Math.max(
        viewportSize.width * 0.5,
        viewportSize.width - estHalfW - 14,
      );
      const clampedX = Math.max(minClampedX, Math.min(maxClampedX, basePt.x));

      let chosenY = basePt.y;
      let fits = false;
      for (const dy of [0, -22, 22, -40, 40]) {
        const candidateY = Math.max(
          22,
          Math.min(viewportSize.height - 48, basePt.y + dy),
        );
        const rect: PlacedRect = {
          x1: clampedX - estHalfW,
          y1: candidateY - 12,
          x2: clampedX + estHalfW,
          y2: candidateY + 12,
        };
        if (isFocused || !rectsOverlap(placed, rect)) {
          placed.push(rect);
          chosenY = candidateY;
          fits = true;
          break;
        }
      }

      if (!fits) {
        continue;
      }

      let displayCount = cluster.pointIndices.length;
      let statusDim = 1;
      if (statusMatchedIds) {
        let matchedInCluster = 0;
        for (const idx of cluster.pointIndices) {
          const pt = plotData[idx];
          if (pt && statusMatchedIds.has(pt.id || pt.book.id)) {
            matchedInCluster += 1;
          }
        }
        displayCount = matchedInCluster;
        if (matchedInCluster === 0 && !isFocused) {
          statusDim = 0.28;
        }
      }

      const focusDim = focusedClusterId === null || isFocused ? 1.0 : 0.34;

      labels.push({
        cluster,
        x: clampedX,
        y: chosenY,
        isFocused,
        opacity: lodWeights.bannerOpacity * focusDim * statusDim,
        displayCount,
      });
    }

    return labels;
  }, [
    clustersGeometry,
    plotData,
    statusMatchedIds,
    cameraSnapshot,
    viewportSize,
    lodWeights.bannerOpacity,
    focusedClusterId,
    worldToScreen,
  ]);

  // 4-quadrant title callouts (Tier 2 + selected/hovered/search matches)
  const visibleTitleCallouts = useMemo(() => {
    const anchorSet = new Set<number>();
    if (lodWeights.titleOpacity > 0.05) {
      for (const c of clustersGeometry) {
        if (c.anchorIndices) {
          for (const idx of c.anchorIndices) {
            anchorSet.add(idx);
          }
        }
      }
    }

    const candidates: number[] = [];
    for (let i = 0; i < plotData.length; i++) {
      const id = plotData[i].id || plotData[i].book.id;
      // The selected star renders its own dedicated cover plate on tap/click
      if (id === selectedStarId) {
        continue;
      }
      const isPriority =
        id === hoveredStarId ||
        selectedNeighborMap.has(id) ||
        (matchingStarIds ? matchingStarIds.has(id) : false);

      if (statusMatchedIds && !statusMatchedIds.has(id) && !isPriority) {
        continue;
      }

      if (
        isPriority ||
        (lodWeights.titleOpacity > 0.08 &&
          (anchorSet.has(i) || cameraSnapshot.zoom >= 1.85))
      ) {
        candidates.push(i);
      }
    }

    candidates.sort((a, b) => {
      const idA = plotData[a].id || plotData[a].book.id;
      const idB = plotData[b].id || plotData[b].book.id;
      const score = (id: string, idx: number) =>
        id === selectedStarId
          ? 100
          : id === hoveredStarId
            ? 95
            : selectedNeighborMap.has(id)
              ? 85
              : matchingStarIds?.has(id)
                ? 75
                : anchorSet.has(idx)
                  ? 40
                  : 10;
      return score(idB, b) - score(idA, a);
    });

    const placed: PlacedRect[] = [];
    const callouts: Array<{
      star: ScatterPoint;
      id: string;
      x: number;
      y: number;
      align: 'right' | 'left' | 'top' | 'bottom';
      isSelected: boolean;
      isHovered: boolean;
      isNeighbor: boolean;
      affinityPct: number | null;
      opacity: number;
    }> = [];

    for (const idx of candidates) {
      if (callouts.length >= 28) {
        break;
      }
      const pt = plotData[idx];
      const id = pt.id || pt.book.id;
      const isSelected = id === selectedStarId;
      const isHovered = id === hoveredStarId;
      const isNeighbor = selectedNeighborMap.has(id);
      const isPriority =
        isSelected ||
        isHovered ||
        isNeighbor ||
        (matchingStarIds ? matchingStarIds.has(id) : false);

      const sp = worldToScreen(
        pt.x,
        pt.y,
        cameraSnapshot,
        viewportSize.width,
        viewportSize.height,
      );
      if (
        sp.x < 24 ||
        sp.x > viewportSize.width - 24 ||
        sp.y < 20 ||
        sp.y > viewportSize.height - 46
      ) {
        continue;
      }

      const estW = Math.min(26, (pt.book.title || '').length) * 6.0 + 26;
      const slots: Array<{
        align: 'right' | 'left' | 'top' | 'bottom';
        rect: PlacedRect;
      }> = [
        {
          align: 'right',
          rect: {
            x1: sp.x + 10,
            y1: sp.y - 12,
            x2: sp.x + 10 + estW,
            y2: sp.y + 12,
          },
        },
        {
          align: 'left',
          rect: {
            x1: sp.x - 10 - estW,
            y1: sp.y - 12,
            x2: sp.x - 10,
            y2: sp.y + 12,
          },
        },
        {
          align: 'top',
          rect: {
            x1: sp.x - estW * 0.5,
            y1: sp.y - 34,
            x2: sp.x + estW * 0.5,
            y2: sp.y - 10,
          },
        },
        {
          align: 'bottom',
          rect: {
            x1: sp.x - estW * 0.5,
            y1: sp.y + 10,
            x2: sp.x + estW * 0.5,
            y2: sp.y + 34,
          },
        },
      ];

      let chosenAlign: 'right' | 'left' | 'top' | 'bottom' | null = null;
      for (const slot of slots) {
        const inViewport =
          slot.rect.x1 >= 8 &&
          slot.rect.x2 <= viewportSize.width - 8 &&
          slot.rect.y1 >= 8 &&
          slot.rect.y2 <= viewportSize.height - 44;
        if (
          (inViewport && !rectsOverlap(placed, slot.rect)) ||
          ((isSelected || isHovered) && slot.align === 'right')
        ) {
          placed.push(slot.rect);
          chosenAlign = slot.align;
          break;
        }
      }

      if (!chosenAlign) {
        continue;
      }

      const sim = selectedNeighborMap.get(id);
      callouts.push({
        star: pt,
        id,
        x: sp.x,
        y: sp.y,
        align: chosenAlign,
        isSelected,
        isHovered,
        isNeighbor,
        affinityPct: typeof sim === 'number' ? Math.round(sim * 100) : null,
        opacity: isPriority ? 1 : lodWeights.titleOpacity,
      });
    }

    return callouts;
  }, [
    plotData,
    clustersGeometry,
    selectedStarId,
    hoveredStarId,
    selectedNeighborMap,
    matchingStarIds,
    statusMatchedIds,
    lodWeights.titleOpacity,
    lodWeights.coverOpacity,
    cameraSnapshot,
    viewportSize,
    worldToScreen,
  ]);

  // On-demand book cover plate strictly for the currently tapped/clicked star
  const selectedStarCoverPlate = useMemo(() => {
    if (!selectedStar) {
      return null;
    }

    const sp = worldToScreen(
      selectedStar.x,
      selectedStar.y,
      cameraSnapshot,
      viewportSize.width,
      viewportSize.height,
    );
    if (
      sp.x < -60 ||
      sp.x > viewportSize.width + 60 ||
      sp.y < -60 ||
      sp.y > viewportSize.height + 60
    ) {
      return null;
    }

    const color = resolveStarLensColor(
      selectedStar,
      colorLens,
      isDark,
      genreIndexMap,
    ).blended;

    return {
      star: selectedStar,
      id: selectedStar.id || selectedStar.book.id,
      x: sp.x,
      y: sp.y,
      placeBelow: sp.y < 126,
      color,
    };
  }, [
    selectedStar,
    cameraSnapshot,
    viewportSize,
    colorLens,
    isDark,
    genreIndexMap,
    worldToScreen,
  ]);

  const computeCalloutTransform = (
    x: number,
    y: number,
    align: 'right' | 'left' | 'top' | 'bottom',
  ): string => {
    switch (align) {
      case 'left':
        return `translate3d(${Math.round(x - 10)}px, ${Math.round(y)}px, 0) translate(-100%, -50%)`;
      case 'top':
        return `translate3d(${Math.round(x)}px, ${Math.round(y - 10)}px, 0) translate(-50%, -100%)`;
      case 'bottom':
        return `translate3d(${Math.round(x)}px, ${Math.round(y + 10)}px, 0) translate(-50%, 0%)`;
      case 'right':
      default:
        return `translate3d(${Math.round(x + 10)}px, ${Math.round(y)}px, 0) translateY(-50%)`;
    }
  };

  return (
    <>
      <div
        aria-label="Constellation Map Semantic Overlay"
        className="absolute inset-0 pointer-events-none overflow-hidden z-10"
      >
        <div
          ref={overlayTransformRef}
          className="absolute inset-0 origin-center will-change-transform"
        >
          {/* Tier 1: Unboxed Editorial Cartographic Theme Labels */}
          {visibleClusterLabels.map(
            ({cluster, x, y, isFocused, opacity, displayCount}) => (
              <button
                key={`banner-${cluster.clusterId}`}
                type="button"
                onClick={() => onFocusCluster(cluster.clusterId)}
                style={{
                  left: 0,
                  top: 0,
                  transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) translate(-50%, -50%)`,
                  opacity,
                  textShadow:
                    '0 0 8px var(--color-background), 0 0 3px var(--color-background)',
                }}
                className={`pointer-events-auto absolute will-change-transform inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border transition-colors cursor-pointer ${
                  isFocused
                    ? 'bg-surface/90 text-on-surface border-tertiary/60 shadow-xs'
                    : 'bg-transparent border-transparent text-on-surface/90 hover:bg-surface/85 hover:border-outline-variant/70'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{backgroundColor: cluster.color}}
                />
                <span className="font-display text-[11px] font-bold tracking-[0.06em] uppercase whitespace-nowrap">
                  {cluster.name}
                </span>
                <span className="font-mono tabular-nums text-[10px] font-medium text-on-surface-variant">
                  {displayCount}
                </span>
              </button>
            ),
          )}

          {/* Tier 2: Crisp Hairline Book Title Callouts */}
          {visibleTitleCallouts.map(
            ({
              star,
              id,
              x,
              y,
              align,
              isSelected,
              isHovered,
              isNeighbor,
              affinityPct,
              opacity,
            }) => (
              <button
                key={`title-${id}`}
                type="button"
                onClick={() => onFocusStar(star)}
                style={{
                  left: 0,
                  top: 0,
                  transform: computeCalloutTransform(x, y, align),
                  opacity,
                }}
                className={`pointer-events-auto absolute will-change-transform inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-left transition-colors cursor-pointer ${
                  isSelected || isHovered
                    ? 'bg-surface text-on-surface border-tertiary shadow-sm z-20'
                    : isNeighbor
                      ? 'bg-surface/95 text-on-surface border-tertiary/45 shadow-2xs z-10'
                      : 'bg-surface/90 text-on-surface border-outline-variant/65 hover:bg-surface'
                }`}
              >
                <span className="font-sans text-[11px] font-semibold truncate max-w-[165px]">
                  {star.book.title}
                </span>
                {affinityPct !== null && (
                  <span className="font-mono tabular-nums text-[10px] font-semibold text-tertiary shrink-0">
                    {affinityPct}%
                  </span>
                )}
              </button>
            ),
          )}

          {/* Selected Star Cover Plate — shown strictly when a star is tapped/clicked */}
          {selectedStarCoverPlate && (
            <button
              key={`cover-${selectedStarCoverPlate.id}`}
              type="button"
              data-testid="selected-star-cover-plate"
              onClick={() => onFocusStar(selectedStarCoverPlate.star)}
              style={{
                left: 0,
                top: 0,
                transform: selectedStarCoverPlate.placeBelow
                  ? `translate3d(${Math.round(selectedStarCoverPlate.x)}px, ${Math.round(selectedStarCoverPlate.y + 16)}px, 0) translate(-50%, 0%)`
                  : `translate3d(${Math.round(selectedStarCoverPlate.x)}px, ${Math.round(selectedStarCoverPlate.y - 16)}px, 0) translate(-50%, -100%)`,
              }}
              className="pointer-events-auto absolute will-change-transform flex flex-col items-center gap-1 p-1.5 rounded-lg border bg-surface border-tertiary shadow-md z-20 ring-2 ring-tertiary/30 transition-colors cursor-pointer"
            >
              <ArchivalCoverImage
                src={selectedStarCoverPlate.star.book.coverUrl}
                alt={selectedStarCoverPlate.star.book.title}
                author={selectedStarCoverPlate.star.book.author}
                publishedYear={selectedStarCoverPlate.star.book.publishedDate}
                variant="micro"
                loading="lazy"
                className="w-11 h-16 rounded-xs border border-outline-variant/40 shrink-0"
              />
              <span className="inline-flex items-center gap-1 max-w-[84px]">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-xs shrink-0"
                  style={{backgroundColor: selectedStarCoverPlate.color}}
                />
                <span className="font-display text-[10px] font-semibold text-on-surface leading-tight truncate">
                  {selectedStarCoverPlate.star.book.title}
                </span>
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Desktop Text-Only Hover Tooltip (book covers appear strictly on tap/click) */}
      {hoveredStar && hoveredStar.id !== selectedStarId && (
        <div className="hidden lg:block absolute bottom-16 left-3 z-20 max-w-xs pointer-events-none bg-surface border border-outline-variant/80 rounded-xl px-3 py-2.5 shadow-elevation-2 text-on-surface">
          <div className="flex items-start gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-xs shrink-0 mt-1"
              style={{
                backgroundColor: resolveStarLensColor(
                  hoveredStar,
                  colorLens,
                  isDark,
                  genreIndexMap,
                ).blended,
              }}
            />
            <div className="min-w-0 flex-1">
              <p className="font-display text-xs font-bold text-on-surface truncate">
                {hoveredStar.book.title}
              </p>
              <p className="text-[11px] font-sans text-on-surface-variant truncate">
                {hoveredStar.book.author || 'Unknown Author'}
              </p>
              {hoveredStar.clusterId >= 0 &&
                clusterNames[hoveredStar.clusterId] && (
                  <p className="text-[10px] font-sans text-on-surface-variant truncate mt-0.5">
                    {clusterNames[hoveredStar.clusterId]}
                  </p>
                )}
              <p className="text-[10px] font-sans text-tertiary font-medium mt-1">
                Click to inspect cover &amp; kindred books
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export interface ConstellationZoomControlsProps {
  zoomDisplay: number;
  zoomReadoutRef?: React.RefObject<HTMLSpanElement | null>;
  onZoomStep: (factor: number) => void;
  onResetView: () => void;
}

/**
 * Compact floating Zoom & Fit bar matching `WorldMapCanvas` verbatim.
 */
export function ConstellationZoomControls({
  zoomDisplay,
  zoomReadoutRef,
  onZoomStep,
  onResetView,
}: ConstellationZoomControlsProps) {
  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-surface/95 backdrop-blur-sm border border-outline-variant/80 shadow-sm text-on-surface">
      <button
        type="button"
        onClick={e => {
          e.stopPropagation();
          onZoomStep(0.78);
        }}
        title="Zoom out"
        aria-label="Zoom out"
        className="p-1.5 rounded-lg hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
      >
        <ZoomOut className="w-4 h-4" />
      </button>

      <span
        ref={zoomReadoutRef}
        className="font-mono tabular-nums text-xs font-semibold text-on-surface min-w-[3.25rem] text-center"
      >
        {zoomDisplay}%
      </span>

      <button
        type="button"
        onClick={e => {
          e.stopPropagation();
          onZoomStep(1.28);
        }}
        title="Zoom in"
        aria-label="Zoom in"
        className="p-1.5 rounded-lg hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
      >
        <ZoomIn className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={e => {
          e.stopPropagation();
          onResetView();
        }}
        title="Fit entire star chart"
        aria-label="Fit Chart"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant/50 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ml-0.5"
      >
        <Maximize2 className="w-3.5 h-3.5" />
        <span>Fit Chart</span>
      </button>
    </div>
  );
}
