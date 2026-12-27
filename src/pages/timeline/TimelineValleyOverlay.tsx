import {useMemo} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Maximize2,
  Shuffle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  formatYear,
  type ProjectedBookMarker,
  type ProjectedEraMarker,
  type ProjectedMarginTick,
  type ValleyBookSlot,
  type ValleyEraNode,
  type ValleyLodWeights,
} from './valleyTypes';

interface PlacedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface TimelineValleyOverlayProps {
  eraNodes: readonly ValleyEraNode[];
  bookSlots: readonly ValleyBookSlot[];
  projectedEras: readonly ProjectedEraMarker[];
  projectedBooks: readonly ProjectedBookMarker[];
  marginTicks: readonly ProjectedMarginTick[];
  lodWeights: ValleyLodWeights;
  focalEraKey: number | null;
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  hoveredBookId: string | null;
  highlightedBookId: string | null;
  hasInteracted: boolean;
  onSelectCluster: (clusterKey: number) => void;
  onHoverCluster: (clusterKey: number | null) => void;
  onStepEra: (direction: -1 | 1) => void;
  onZoomStep: (factor: number) => void;
  onResetVista: () => void;
  onShuffleArt?: () => void;
}

export function TimelineValleyOverlay({
  eraNodes,
  bookSlots,
  projectedEras,
  projectedBooks,
  marginTicks,
  lodWeights,
  focalEraKey,
  selectedClusterKey,
  hoveredClusterKey,
  hoveredBookId,
  highlightedBookId,
  hasInteracted,
  onSelectCluster,
  onHoverCluster,
  onStepEra,
  onZoomStep,
  onResetVista,
  onShuffleArt,
}: TimelineValleyOverlayProps) {
  const eraByKey = useMemo(() => {
    const map = new Map<number, ValleyEraNode>();
    for (const node of eraNodes) {
      map.set(node.cluster.key, node);
    }
    return map;
  }, [eraNodes]);

  const slotById = useMemo(() => {
    const map = new Map<string, ValleyBookSlot>();
    for (const slot of bookSlots) {
      map.set(slot.id, slot);
    }
    return map;
  }, [bookSlots]);

  const maxBooksInEra = useMemo(
    () => Math.max(1, ...eraNodes.map(n => n.cluster.books.length)),
    [eraNodes],
  );

  const chapterEraNode = useMemo(() => {
    const activeKey =
      selectedClusterKey ?? hoveredClusterKey ?? focalEraKey ?? null;
    if (activeKey !== null) {
      return eraByKey.get(activeKey) ?? null;
    }
    return eraNodes[0] ?? null;
  }, [selectedClusterKey, hoveredClusterKey, focalEraKey, eraByKey, eraNodes]);

  // Deduplicate vertical margin scale ticks so numerals never collide
  const visibleMarginTicks = useMemo(() => {
    const sorted = [...marginTicks].sort((a, b) => a.screenY - b.screenY);
    const accepted: ProjectedMarginTick[] = [];
    for (const tick of sorted) {
      const prev = accepted[accepted.length - 1];
      if (prev && Math.abs(tick.screenY - prev.screenY) < 28) {
        if (tick.isFocal && !prev.isFocal) {
          accepted[accepted.length - 1] = tick;
        }
        continue;
      }
      accepted.push(tick);
    }
    return accepted;
  }, [marginTicks]);

  // Unboxed Tufte direct-labeled era annotations with collision avoidance
  const visibleEraLandmarks = useMemo(() => {
    const candidates = projectedEras
      .filter(p => p.visible)
      .map(p => {
        const node = eraByKey.get(p.clusterKey);
        if (!node) {
          return null;
        }
        const isSelected = selectedClusterKey === node.cluster.key;
        const isHovered = hoveredClusterKey === node.cluster.key;
        const isFocal = focalEraKey === node.cluster.key;
        const priority = isSelected
          ? 10000
          : isHovered
            ? 5000
            : isFocal
              ? 3000
              : node.cluster.books.length * 10 + (1 - p.depth);
        return {projected: p, node, isSelected, isHovered, isFocal, priority};
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.priority - a.priority);

    const placed: PlacedRect[] = [];
    const overlaps = (r: PlacedRect) =>
      placed.some(
        b => r.x1 < b.x2 && r.x2 > b.x1 && r.y1 < b.y2 && r.y2 > b.y1,
      );

    const accepted: typeof candidates = [];
    for (const item of candidates) {
      const labelLen = Math.min(26, item.node.cluster.label.length);
      const estHalfW = Math.max(64, labelLen * 3.6 + 24);
      const estHalfH = 26;
      const rect: PlacedRect = {
        x1: item.projected.screenX - estHalfW,
        y1: item.projected.screenY - estHalfH * 2 - 10,
        x2: item.projected.screenX + estHalfW,
        y2: item.projected.screenY + 8,
      };

      if (
        !item.isSelected &&
        !item.isHovered &&
        !item.isFocal &&
        overlaps(rect)
      ) {
        continue;
      }
      placed.push(rect);
      accepted.push(item);
    }

    return accepted;
  }, [
    projectedEras,
    eraByKey,
    selectedClusterKey,
    hoveredClusterKey,
    focalEraKey,
  ]);

  const hoveredBookOverlay = useMemo(() => {
    const activeId = hoveredBookId || highlightedBookId;
    if (!activeId) {
      return null;
    }
    const marker = projectedBooks.find(b => b.bookId === activeId);
    if (!marker) {
      return null;
    }
    const slot = slotById.get(marker.slotId);
    if (!slot) {
      return null;
    }
    return {marker, slot};
  }, [hoveredBookId, highlightedBookId, projectedBooks, slotById]);

  const visibleDetailCaptions = useMemo(() => {
    if (lodWeights.detailLabelOpacity < 0.35) {
      return [];
    }
    const activeId = hoveredBookId || highlightedBookId;
    const placed: PlacedRect[] = [];
    const items: Array<{marker: ProjectedBookMarker; slot: ValleyBookSlot}> =
      [];

    for (const marker of projectedBooks) {
      if (marker.bookId === activeId) {
        continue;
      }
      const slot = slotById.get(marker.slotId);
      if (!slot) {
        continue;
      }
      const rect: PlacedRect = {
        x1: marker.screenX - 58,
        y1: marker.screenY - 26,
        x2: marker.screenX + 58,
        y2: marker.screenY + 6,
      };
      const collides = placed.some(
        b =>
          rect.x1 < b.x2 && rect.x2 > b.x1 && rect.y1 < b.y2 && rect.y2 > b.y1,
      );
      if (collides) {
        continue;
      }
      placed.push(rect);
      items.push({marker, slot});
      if (items.length >= 8) {
        break;
      }
    }
    return items;
  }, [
    lodWeights.detailLabelOpacity,
    projectedBooks,
    slotById,
    hoveredBookId,
    highlightedBookId,
  ]);

  const chapterYearRange = chapterEraNode
    ? chapterEraNode.cluster.maxYear > chapterEraNode.cluster.minYear
      ? `${formatYear(chapterEraNode.cluster.minYear)} – ${formatYear(chapterEraNode.cluster.maxYear)}`
      : formatYear(chapterEraNode.cluster.minYear)
    : null;

  return (
    <div
      className="absolute inset-0 pointer-events-none overflow-hidden select-none"
      aria-label="Chronicle River Era Landmarks"
    >
      {/* Tufte Slim Editorial Running Ledger Header — clean folio rule, zero bulky box */}
      {chapterEraNode && (
        <div
          data-testid="timeline-chapter-cartouche"
          className="absolute inset-x-0 top-0 z-20 px-3 sm:px-4 py-2 bg-background/92 border-b border-outline-variant/45 transition-colors duration-200"
        >
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span className="text-[10px] sm:text-[11px] font-mono tabular-nums uppercase tracking-wider text-tertiary font-semibold shrink-0">
                {chapterYearRange}
              </span>
              <span
                aria-hidden="true"
                className="text-outline-variant shrink-0 text-[10px]"
              >
                ·
              </span>
              <span className="text-xs sm:text-sm font-display font-bold tracking-tight text-on-surface truncate">
                {chapterEraNode.cluster.label}
              </span>
            </div>
            <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-wider text-on-surface-variant/90 shrink-0">
              {chapterEraNode.biomeLabel}
            </span>
          </div>
          <p className="hidden md:block text-[11px] font-sans text-on-surface-variant/90 truncate mt-0.5 max-w-2xl">
            {chapterEraNode.narrativeSummary}
          </p>
        </div>
      )}

      {/* Edward Tufte Left-Margin Live Chronological Ruler & Density Micro-Bars */}
      {visibleMarginTicks.length > 0 && (
        <div
          aria-hidden="true"
          className="hidden sm:block absolute left-2 top-11 bottom-11 z-10 w-24 pointer-events-none"
        >
          <div className="absolute left-0 top-0 bottom-0 w-px bg-on-surface/15" />
          {visibleMarginTicks.map(tick => {
            const barWidthPx = Math.max(
              4,
              Math.round((tick.bookCount / maxBooksInEra) * 20),
            );
            return (
              <div
                key={tick.key}
                style={{
                  transform: `translate3d(0, ${(tick.screenY - 44).toFixed(1)}px, 0)`,
                }}
                className="absolute top-0 left-0 -translate-y-1/2 flex items-center gap-1.5"
              >
                <span
                  className={
                    tick.isFocal
                      ? 'w-2.5 h-[1.5px] bg-tertiary'
                      : 'w-1.5 h-px bg-on-surface/40'
                  }
                />
                <span
                  className={`text-[9px] font-mono tabular-nums leading-none px-1 py-0.5 rounded bg-background/65 backdrop-blur-[2px] ${
                    tick.isFocal
                      ? 'font-semibold text-tertiary'
                      : 'text-on-surface-variant/85'
                  }`}
                >
                  {tick.yearLabel}
                </span>
                <span
                  style={{width: `${barWidthPx}px`}}
                  className={`h-[3px] rounded-full ${
                    tick.isFocal ? 'bg-tertiary/80' : 'bg-atlas/55'
                  }`}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Subtle Bottom-Left Scroll Cue (dismissed automatically once scrolling begins) */}
      {!hasInteracted && eraNodes.length > 1 && (
        <div className="hidden sm:block absolute bottom-3 left-3.5 z-20 px-2.5 py-1 rounded-md bg-background/78 backdrop-blur-[4px] border border-outline-variant/45 text-[11px] font-sans text-on-surface-variant">
          Scroll down to journey through history · Click any era or cover
        </div>
      )}

      {/* Unboxed Tufte Direct-Labeled Era Landmarks Anchored with Hairline Stems */}
      {visibleEraLandmarks.map(
        ({projected, node, isSelected, isHovered, isFocal}) => {
          const bookCount = node.cluster.books.length;
          const bookNoun = bookCount === 1 ? 'book' : 'books';
          const yearDisplay =
            node.cluster.maxYear > node.cluster.minYear
              ? `${formatYear(node.cluster.minYear)} – ${formatYear(node.cluster.maxYear)}`
              : formatYear(node.cluster.minYear);
          const topEdgeFade = Math.max(
            0,
            Math.min(1, (projected.screenY - 82) / 42),
          );
          const baseOpacity =
            selectedClusterKey !== null && !isSelected && !isHovered
              ? 0.52
              : lodWeights.eraLabelOpacity;
          const dimOpacity = baseOpacity * topEdgeFade;
          if (dimOpacity < 0.04) {
            return null;
          }

          const finishedPct =
            bookCount > 0
              ? Math.round((node.finishedCount / bookCount) * 100)
              : 0;
          const readingPct =
            bookCount > 0
              ? Math.round((node.readingCount / bookCount) * 100)
              : 0;
          const isEmphasized = isSelected || isHovered || isFocal;

          return (
            <div
              key={`valley-era-${node.cluster.key}`}
              style={{
                transform: `translate3d(${projected.screenX.toFixed(1)}px, ${projected.screenY.toFixed(1)}px, 0)`,
                opacity: dimOpacity,
                zIndex: isSelected ? 25 : isHovered ? 22 : isFocal ? 18 : 12,
              }}
              className="absolute top-0 left-0 -translate-x-1/2 -translate-y-full transition-opacity duration-200 flex flex-col items-center"
            >
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  onSelectCluster(node.cluster.key);
                }}
                onMouseEnter={() => onHoverCluster(node.cluster.key)}
                onMouseLeave={() => onHoverCluster(null)}
                onFocus={() => onHoverCluster(node.cluster.key)}
                onBlur={() => onHoverCluster(null)}
                aria-pressed={isSelected}
                aria-label={`Explore ${node.cluster.label} (${bookCount} ${bookNoun})`}
                className={`pointer-events-auto group relative flex flex-col items-center text-center px-2 py-0.5 rounded-sm transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/70 ${
                  isSelected
                    ? 'bg-background/95 border-b-2 border-tertiary'
                    : isHovered || isFocal
                      ? 'bg-background/90 border-b border-tertiary/80'
                      : 'bg-background/82 border-b border-on-surface/20 hover:border-tertiary/70'
                }`}
              >
                <span className="flex items-center gap-1.5 text-[10px] font-mono tabular-nums text-on-surface-variant whitespace-nowrap leading-tight">
                  <span
                    className={
                      isEmphasized
                        ? 'font-semibold text-tertiary'
                        : 'font-semibold text-on-surface/85'
                    }
                  >
                    {yearDisplay}
                  </span>
                  <span aria-hidden="true" className="text-outline-variant">
                    ·
                  </span>
                  <span>
                    {bookCount} {bookNoun}
                  </span>
                </span>

                <span className="text-xs sm:text-[13px] font-display font-bold tracking-tight text-on-surface whitespace-nowrap max-w-[205px] truncate mt-0.5 leading-tight">
                  {node.cluster.label}
                </span>

                {/* Tufte Inline Reading-Progress Micro-Sparkbar */}
                <span
                  aria-hidden="true"
                  className="mt-1 w-14 h-[2px] rounded-full bg-on-surface/15 overflow-hidden flex"
                >
                  {finishedPct > 0 && (
                    <span
                      style={{width: `${finishedPct}%`}}
                      className="h-full bg-tertiary"
                    />
                  )}
                  {readingPct > 0 && (
                    <span
                      style={{width: `${readingPct}%`}}
                      className="h-full bg-atlas"
                    />
                  )}
                </span>
              </button>

              {/* Delicate 1px Tufte Drafting Leader Stem touching top of open river medallion */}
              <span
                aria-hidden="true"
                className={`w-px h-3 transition-colors ${
                  isEmphasized ? 'bg-tertiary' : 'bg-on-surface/45'
                }`}
              />
            </div>
          );
        },
      )}

      {/* Close-Inspection Minimal Unboxed Book Micro-Captions */}
      {visibleDetailCaptions.map(({marker, slot}) => (
        <div
          key={`book-caption-${slot.id}`}
          style={{
            transform: `translate3d(${marker.screenX.toFixed(1)}px, ${marker.screenY.toFixed(1)}px, 0)`,
            opacity: Math.min(0.92, lodWeights.detailLabelOpacity),
          }}
          className="absolute top-0 left-0 -translate-x-1/2 -translate-y-full pb-1 z-15 pointer-events-none"
        >
          <div className="px-1.5 py-0.5 rounded bg-background/80 dark:bg-surface-container-low/84 backdrop-blur-[2px] max-w-[136px] text-center">
            <p className="text-[10px] font-display font-semibold text-on-surface truncate leading-tight">
              {slot.book.title}
            </p>
            <p className="text-[9px] font-mono tabular-nums text-on-surface-variant leading-tight">
              {formatYear(slot.startYear)}
            </p>
          </div>
        </div>
      ))}

      {/* Hovered / Highlighted Exhibition Book Archival Callout */}
      {hoveredBookOverlay && (
        <div
          style={{
            transform: `translate3d(${hoveredBookOverlay.marker.screenX.toFixed(1)}px, ${hoveredBookOverlay.marker.screenY.toFixed(1)}px, 0)`,
          }}
          className="absolute top-0 left-0 -translate-x-1/2 -translate-y-full pb-2 z-30 pointer-events-none"
        >
          <div className="px-3 py-2 rounded-xl bg-surface/95 dark:bg-surface-container-high/95 backdrop-blur-[6px] border border-tertiary/55 shadow-md max-w-[230px]">
            <p className="text-xs font-display font-bold text-on-surface leading-snug line-clamp-2">
              {hoveredBookOverlay.slot.book.title}
            </p>
            <p className="text-[11px] font-sans text-on-surface-variant truncate mt-0.5">
              {hoveredBookOverlay.slot.book.author || 'Unknown Author'}
            </p>
            <p className="text-[10px] font-mono tabular-nums font-semibold text-tertiary mt-1">
              {hoveredBookOverlay.slot.endYear >
              hoveredBookOverlay.slot.startYear
                ? `${formatYear(hoveredBookOverlay.slot.startYear)} – ${formatYear(hoveredBookOverlay.slot.endYear)}`
                : formatYear(hoveredBookOverlay.slot.startYear)}
            </p>
          </div>
        </div>
      )}

      {/* Bottom-Right Slim Archival Navigation & Zoom Strip */}
      <div className="absolute bottom-2.5 right-2.5 sm:bottom-3.5 sm:right-3.5 z-20 pointer-events-auto flex items-center gap-0.5 p-1 rounded-xl bg-background/85 dark:bg-surface-container-low/86 backdrop-blur-[6px] border border-outline-variant/55 shadow-2xs">
        <button
          type="button"
          onClick={() => onStepEra(-1)}
          aria-label="Earlier historical era"
          title="Earlier era (Up Arrow)"
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
        >
          <ChevronUp className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onStepEra(1)}
          aria-label="Later historical era"
          title="Later era (Down Arrow)"
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
        <span
          aria-hidden="true"
          className="w-px h-4 bg-outline-variant/55 mx-0.5"
        />
        <button
          type="button"
          onClick={() => onZoomStep(1.32)}
          aria-label="Zoom in to riverbank"
          title="Zoom in (+)"
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onZoomStep(1 / 1.32)}
          aria-label="Zoom out to grand panorama"
          title="Zoom out (-)"
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onResetVista}
          aria-label="Reset valley vista"
          title="Reset vista (0)"
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        {onShuffleArt && (
          <>
            <span
              aria-hidden="true"
              className="w-px h-4 bg-outline-variant/55 mx-0.5"
            />
            <button
              type="button"
              onClick={onShuffleArt}
              aria-label="Shuffle era illustrations"
              title="Shuffle riverbank artwork"
              className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-tertiary hover:bg-surface-container transition-colors cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
