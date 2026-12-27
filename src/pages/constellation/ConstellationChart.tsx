import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {useParams, useSearchParams} from 'react-router-dom';
import {Layers, Sparkles} from 'lucide-react';
import {useResolvedDarkTheme} from '../../hooks/useResolvedDarkTheme';
import {VisualizerWorkspaceLayout} from '../../components/visualizer/VisualizerWorkspaceLayout';
import {
  computeReadingStatusCounts,
  parseVisualizerStatusFilter,
} from '../../components/visualizer/visualizerFilters';
import {renderConstellationFrame} from './constellationCanvasRenderer';
import {ConstellationInspector} from './ConstellationInspector';
import {
  ConstellationSemanticOverlay,
  ConstellationZoomControls,
} from './ConstellationSemanticOverlay';
import {ConstellationToolbar} from './ConstellationToolbar';
import {
  buildClustersGeometry,
  buildConstellationSemanticWebEdges,
  buildPaperStipples,
  buildStarByIdMap,
} from './constellationGeometryBuilder';
import {SpatialGridIndex} from './spatialIndex';
import {
  CLUSTER_COLORS,
  type ClusterGeometry,
  type ConstellationChartProps,
  type ConstellationColorLens,
  type ConstellationStatusFilter,
  type StippleGrain,
  buildGenreIndexMap,
  buildLensLegend,
  computeSemanticLod,
  normalizeConstellationStatus,
} from './types';
import {useConstellationCamera} from './useConstellationCamera';
import {useConstellationInteractions} from './useConstellationInteractions';

export {CLUSTER_COLORS};

const VALID_LENSES = new Set<ConstellationColorLens>([
  'themes',
  'status',
  'genre',
  'era',
]);

const LENS_FOOTER_LABELS: Record<ConstellationColorLens, string> = {
  themes: 'Themes',
  status: 'Reading Status',
  genre: 'Genre',
  era: 'Publication Era',
};

function parseColorLens(raw: string | null): ConstellationColorLens {
  if (raw && VALID_LENSES.has(raw as ConstellationColorLens)) {
    return raw as ConstellationColorLens;
  }
  return 'themes';
}

export function ConstellationChart({
  plotData,
  clusterNames,
  clusterTheses = {},
  crossClusterBridges = [],
  semanticWebEdges: propSemanticWebEdges,
  libraryId: propLibraryId,
  isReadingMode = false,
  isOnline = true,
  isRefreshing = false,
  onRefreshMap,
  readingScopeControls,
  controlsSectionId,
  onActiveFilterCountChange,
}: ConstellationChartProps) {
  const {id: routeLibraryId} = useParams<{id: string}>();
  const libraryId = propLibraryId || routeLibraryId;
  const [searchParams, setSearchParams] = useSearchParams();
  const isDark = useResolvedDarkTheme();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const overlayTransformRef = useRef<HTMLDivElement | null>(null);
  const zoomReadoutRef = useRef<HTMLSpanElement | null>(null);
  const tierLabelRef = useRef<HTMLSpanElement | null>(null);

  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({width: 960, height: 580});

  const [selectedStarId, setSelectedStarId] = useState<string | null>(() =>
    searchParams.get('book'),
  );
  const [activeClusterId, setActiveClusterId] = useState<number | null>(() => {
    const rawCluster = searchParams.get('cluster');
    if (rawCluster === null || rawCluster === '') {
      return null;
    }
    const parsed = Number(rawCluster);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  });
  const [colorLens, setColorLens] = useState<ConstellationColorLens>(() =>
    parseColorLens(searchParams.get('lens')),
  );
  const [statusFilter, setStatusFilter] = useState<ConstellationStatusFilter>(
    () => parseVisualizerStatusFilter(searchParams.get('status')),
  );
  const [hoveredStarId, setHoveredStarId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);

  const paperStipples = useMemo<StippleGrain[]>(
    () => buildPaperStipples(90210),
    [],
  );

  const starById = useMemo(() => buildStarByIdMap(plotData), [plotData]);

  const clustersGeometry = useMemo<ClusterGeometry[]>(
    () => buildClustersGeometry(plotData, clusterNames, clusterTheses, isDark),
    [plotData, clusterNames, clusterTheses, isDark],
  );

  const genreIndexMap = useMemo(() => buildGenreIndexMap(plotData), [plotData]);

  const lensLegend = useMemo(
    () => buildLensLegend(plotData, colorLens, isDark, genreIndexMap),
    [plotData, colorLens, isDark, genreIndexMap],
  );

  const spatialIndex = useMemo(
    () => new SpatialGridIndex(plotData, clustersGeometry, 18),
    [plotData, clustersGeometry],
  );

  const semanticWebEdges = useMemo(
    () =>
      buildConstellationSemanticWebEdges(
        plotData,
        starById,
        propSemanticWebEdges,
      ),
    [plotData, starById, propSemanticWebEdges],
  );

  const clusterById = useMemo(() => {
    const map = new Map<number, ClusterGeometry>();
    clustersGeometry.forEach(c => map.set(c.clusterId, c));
    return map;
  }, [clustersGeometry]);

  const handleOpenMobileSheet = useCallback(() => {
    setIsMobileSheetOpen(true);
  }, []);

  const {
    cameraRef,
    cameraSnapshot,
    lastCommittedRef,
    zoomDisplay,
    lodWeights,
    triggerRenderRef,
    getBaseScale,
    worldToScreen,
    screenToWorld,
    focusOnStar,
    focusOnCluster,
    handleResetView,
    handleZoomStep,
    zoomAtScreenPoint,
    pinchAndPan,
    stepCameraPhysics,
  } = useConstellationCamera({
    viewportSize,
    plotData,
    clusterById,
    onSelectStar: setSelectedStarId,
    onSelectCluster: setActiveClusterId,
    onOpenDrawer: handleOpenMobileSheet,
  });

  // Focus URL deep-linked star or cluster once plotData is hydrated
  const didHydrateUrlRef = useRef(false);
  useEffect(() => {
    if (didHydrateUrlRef.current || plotData.length === 0) {
      return;
    }
    didHydrateUrlRef.current = true;
    if (selectedStarId) {
      const target = starById.get(selectedStarId)?.point;
      if (target) {
        focusOnStar(target);
        return;
      }
    }
    if (activeClusterId !== null && clusterById.has(activeClusterId)) {
      focusOnCluster(activeClusterId);
    }
  }, [
    plotData.length,
    selectedStarId,
    activeClusterId,
    starById,
    clusterById,
    focusOnStar,
    focusOnCluster,
  ]);

  // Synchronize selection, color lens, and status filter to URL search params cleanly
  useEffect(() => {
    const currentBook = searchParams.get('book');
    const currentCluster = searchParams.get('cluster');
    const currentLens = searchParams.get('lens') ?? 'themes';
    const currentStatus = searchParams.get('status') ?? 'all';

    const nextBook = selectedStarId;
    const nextCluster =
      activeClusterId !== null ? String(activeClusterId) : null;
    const nextLens = colorLens === 'themes' ? null : colorLens;
    const nextStatus = statusFilter === 'all' ? null : statusFilter;

    if (
      currentBook === nextBook &&
      currentCluster === nextCluster &&
      currentLens === (nextLens ?? 'themes') &&
      currentStatus === (nextStatus ?? 'all')
    ) {
      return;
    }

    setSearchParams(
      prev => {
        const updated = new URLSearchParams(prev);
        const apply = (k: string, v: string | null) => {
          if (v) {
            updated.set(k, v);
          } else {
            updated.delete(k);
          }
        };
        apply('book', nextBook);
        apply('cluster', nextCluster);
        apply('lens', nextLens);
        apply('status', nextStatus);
        return updated;
      },
      {replace: true},
    );
  }, [
    selectedStarId,
    activeClusterId,
    colorLens,
    statusFilter,
    searchParams,
    setSearchParams,
  ]);

  useLayoutEffect(() => {
    const overlayEl = overlayTransformRef.current;
    if (overlayEl) {
      overlayEl.style.transform = '';
    }
  }, [cameraSnapshot, viewportSize]);

  const statusMatchedIds = useMemo(() => {
    if (statusFilter === 'all') {
      return null;
    }
    const set = new Set<string>();
    for (const p of plotData) {
      if (normalizeConstellationStatus(p.book.readingStatus) === statusFilter) {
        set.add(p.id || p.book.id);
      }
    }
    return set;
  }, [plotData, statusFilter]);

  const matchingStarIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return null;
    }
    const set = new Set<string>();
    for (const p of plotData) {
      const id = p.id || p.book.id;
      const title = (p.book.title || '').toLowerCase();
      const author = (p.book.author || '').toLowerCase();
      const genre = (p.book.primaryGenre || '').toLowerCase();
      const cname = (clusterNames[p.clusterId] || '').toLowerCase();
      const cthesis = (clusterTheses[p.clusterId] || '').toLowerCase();
      if (
        title.includes(q) ||
        author.includes(q) ||
        genre.includes(q) ||
        cname.includes(q) ||
        cthesis.includes(q)
      ) {
        set.add(id);
      }
    }
    return set;
  }, [plotData, clusterNames, clusterTheses, searchQuery]);

  const selectedStar = useMemo(() => {
    if (!selectedStarId) {
      return null;
    }
    return starById.get(selectedStarId)?.point || null;
  }, [selectedStarId, starById]);

  const hoveredStar = useMemo(() => {
    if (!hoveredStarId) {
      return null;
    }
    return starById.get(hoveredStarId)?.point || null;
  }, [hoveredStarId, starById]);

  const activeCluster = useMemo(() => {
    const cid =
      activeClusterId !== null
        ? activeClusterId
        : selectedStar
          ? selectedStar.clusterId
          : null;
    if (cid === null || cid < 0) {
      return null;
    }
    return clusterById.get(cid) || null;
  }, [activeClusterId, selectedStar, clusterById]);

  const {
    pointerStateRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleDoubleClick,
    handleCanvasKeyDown,
  } = useConstellationInteractions({
    canvasRef,
    cameraRef,
    triggerRenderRef,
    viewportSize,
    plotData,
    spatialIndex,
    selectedStarId,
    selectedStar,
    activeClusterId,
    hoveredStarId,
    setSelectedStarId,
    setActiveClusterId,
    setHoveredStarId,
    setIsMobileSheetOpen,
    getBaseScale,
    screenToWorld,
    focusOnStar,
    handleResetView,
    handleZoomStep,
    zoomAtScreenPoint,
    pinchAndPan,
  });

  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }

    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        const w = Math.max(300, Math.floor(entry.contentRect.width));
        const h = Math.max(320, Math.floor(entry.contentRect.height));
        setViewportSize(prev =>
          prev.width === w && prev.height === h ? prev : {width: w, height: h},
        );
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let isDisposed = false;

    const drawFrame = () => {
      if (isDisposed) {
        return;
      }

      const isCameraMoving = stepCameraPhysics(
        pointerStateRef.current.isDragging,
      );
      const cam = cameraRef.current;
      const liveLod = computeSemanticLod(cam.zoom);

      const overlayEl = overlayTransformRef.current;
      if (overlayEl) {
        const committed = lastCommittedRef.current;
        const scale =
          getBaseScale(viewportSize.width, viewportSize.height) * cam.zoom;
        const ratio = cam.zoom / Math.max(1e-6, committed.zoom);
        const tx = (committed.x - cam.x) * scale;
        const ty = (committed.y - cam.y) * scale;
        const isIdentity =
          Math.abs(tx) < 0.25 &&
          Math.abs(ty) < 0.25 &&
          Math.abs(ratio - 1) < 0.001;
        overlayEl.style.transform = isIdentity
          ? ''
          : `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${ratio.toFixed(4)})`;
      }

      if (zoomReadoutRef.current) {
        zoomReadoutRef.current.textContent = `${Math.round(cam.zoom * 100)}%`;
      }
      if (tierLabelRef.current) {
        tierLabelRef.current.textContent = liveLod.tierLabel;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr =
          typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const targetW = Math.floor(viewportSize.width * dpr);
        const targetH = Math.floor(viewportSize.height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }

        let ctx: CanvasRenderingContext2D | null;
        try {
          ctx = canvas.getContext('2d');
        } catch {
          ctx = null;
        }

        if (ctx) {
          renderConstellationFrame({
            ctx,
            width: viewportSize.width,
            height: viewportSize.height,
            dpr,
            isDark,
            cam,
            lod: liveLod,
            colorLens,
            genreIndexMap,
            plotData,
            clustersGeometry,
            crossClusterBridges,
            semanticWebEdges,
            paperStipples,
            selectedStarId,
            selectedStar,
            activeClusterId,
            hoveredStarId,
            matchingStarIds,
            statusMatchedIds,
            starById,
            worldToScreen,
            getBaseScale,
          });
        }
      }

      if (isCameraMoving) {
        rafIdRef.current = requestAnimationFrame(drawFrame);
      } else {
        rafIdRef.current = null;
      }
    };

    const scheduleRender = () => {
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(drawFrame);
      }
    };

    triggerRenderRef.current = scheduleRender;
    scheduleRender();

    return () => {
      isDisposed = true;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [
    viewportSize,
    isDark,
    colorLens,
    genreIndexMap,
    plotData,
    clustersGeometry,
    crossClusterBridges,
    semanticWebEdges,
    paperStipples,
    selectedStarId,
    selectedStar,
    activeClusterId,
    hoveredStarId,
    matchingStarIds,
    statusMatchedIds,
    starById,
    worldToScreen,
    getBaseScale,
    stepCameraPhysics,
    cameraRef,
    lastCommittedRef,
    triggerRenderRef,
  ]);

  const statusCounts = useMemo(
    () => computeReadingStatusCounts(plotData.map(p => p.book)),
    [plotData],
  );

  const activeFilterCount =
    (searchQuery.trim().length > 0 ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (colorLens !== 'themes' ? 1 : 0) +
    (activeClusterId !== null ? 1 : 0);

  useEffect(() => {
    onActiveFilterCountChange?.(activeFilterCount);
  }, [activeFilterCount, onActiveFilterCountChange]);

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setColorLens('themes');
    handleResetView();
  }, [handleResetView]);

  const visibleBooksCount = statusMatchedIds
    ? statusMatchedIds.size
    : plotData.length;

  return (
    <VisualizerWorkspaceLayout
      toolbarPosition="bottom"
      desktopRailMode="persistent-rail"
      railClassName="lg:w-[320px] xl:w-[348px]"
      mobileSheet={true}
      mobileSheetTitle="Theme & Book Inspector"
      mobileSheetDescription="Explore reading themes, kindred books, and cross-theme connections."
      inspectorOpen={isMobileSheetOpen}
      onInspectorOpenChange={setIsMobileSheetOpen}
      toolbar={
        <ConstellationToolbar
          id={controlsSectionId}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          totalBooks={plotData.length}
          clustersGeometry={clustersGeometry}
          activeClusterId={activeClusterId}
          colorLens={colorLens}
          onColorLensChange={setColorLens}
          statusFilter={statusFilter}
          statusCounts={statusCounts}
          onStatusFilterChange={setStatusFilter}
          activeFilterCount={activeFilterCount}
          onResetFilters={handleResetFilters}
          lensLegend={lensLegend}
          onResetView={handleResetView}
          onFocusCluster={focusOnCluster}
          isReadingMode={isReadingMode}
          isOnline={isOnline}
          isRefreshing={isRefreshing}
          onRefreshMap={onRefreshMap}
          readingScopeControls={readingScopeControls}
        />
      }
      stage={
        <div
          className="bento-card overflow-hidden h-[70dvh] min-h-[460px] sm:h-[75dvh] lg:h-[calc(100dvh-9rem)] lg:min-h-[540px] max-h-[960px] flex flex-col"
          id="constellation-interaction-stage"
        >
          {/* Clean Archival Cartouche Header Bar (matching WorldMapCanvas) */}
          <div className="z-20 flex flex-wrap justify-between items-center gap-2 bg-surface-container-low/90 border-b border-outline-variant/60 px-3.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles
                className="w-4 h-4 text-tertiary shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs font-sans font-medium text-on-surface truncate">
                Archival Star Chart
              </span>
              <span
                aria-hidden="true"
                className="text-outline-variant hidden sm:inline"
              >
                ·
              </span>
              <span className="text-xs font-sans text-on-surface-variant hidden sm:inline truncate">
                Drag to pan, scroll or pinch to zoom, click any book to trace
                its kin
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span className="font-mono tabular-nums text-[11px] text-on-surface-variant">
                {visibleBooksCount} {visibleBooksCount === 1 ? 'book' : 'books'}{' '}
                · {clustersGeometry.length}{' '}
                {clustersGeometry.length === 1 ? 'theme' : 'themes'}
              </span>
              <button
                type="button"
                onClick={() => setIsMobileSheetOpen(true)}
                aria-label="Themes directory"
                className="lg:hidden inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-sans font-semibold bg-surface border border-outline-variant/70 text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
              >
                <Layers
                  className="w-3.5 h-3.5 text-tertiary"
                  aria-hidden="true"
                />
                <span>Themes</span>
              </button>
            </div>
          </div>

          {/* Interactive Starfield Canvas & Unboxed Semantic Overlay */}
          <div
            ref={containerRef}
            className="relative flex-1 w-full overflow-hidden bg-background select-none"
          >
            <canvas
              ref={canvasRef}
              role="region"
              tabIndex={0}
              aria-label={`Interactive thematic constellation star chart with ${plotData.length} books across ${clustersGeometry.length} themes`}
              aria-describedby="constellation-canvas-instructions"
              onKeyDown={handleCanvasKeyDown}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onDoubleClick={handleDoubleClick}
              className={`w-full h-full block touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 ${
                hoveredStarId
                  ? 'cursor-pointer'
                  : 'cursor-grab active:cursor-grabbing'
              }`}
            />
            <p id="constellation-canvas-instructions" className="sr-only">
              Use Left and Right arrow keys to step between books, Home or End
              to jump to the first or last book, Enter to open the inspector,
              Plus or Minus to zoom, and Escape or 0 to reset the view.
            </p>
            <div role="status" aria-live="polite" className="sr-only">
              {selectedStar
                ? `Selected book: ${selectedStar.book.title}${selectedStar.book.author ? ` by ${selectedStar.book.author}` : ''}${clusterNames[selectedStar.clusterId] ? `, theme ${clusterNames[selectedStar.clusterId]}` : ''}.`
                : ''}
            </div>

            <ConstellationSemanticOverlay
              plotData={plotData}
              clustersGeometry={clustersGeometry}
              clusterNames={clusterNames}
              cameraSnapshot={cameraSnapshot}
              viewportSize={viewportSize}
              lodWeights={lodWeights}
              isDark={isDark}
              colorLens={colorLens}
              genreIndexMap={genreIndexMap}
              overlayTransformRef={overlayTransformRef}
              selectedStarId={selectedStarId}
              selectedStar={selectedStar}
              hoveredStarId={hoveredStarId}
              hoveredStar={hoveredStar}
              activeClusterId={activeClusterId}
              matchingStarIds={matchingStarIds}
              statusMatchedIds={statusMatchedIds}
              worldToScreen={worldToScreen}
              onFocusCluster={focusOnCluster}
              onFocusStar={focusOnStar}
            />

            <ConstellationZoomControls
              zoomDisplay={zoomDisplay}
              zoomReadoutRef={zoomReadoutRef}
              onZoomStep={handleZoomStep}
              onResetView={handleResetView}
            />
          </div>

          {/* Cartographic Scale & Lens Footer (matching WorldMapCanvas) */}
          <div className="z-20 px-4 py-2 border-t border-outline-variant/60 bg-surface-container-low/80 flex justify-between items-center font-mono tabular-nums text-[10px] text-on-surface-variant uppercase tracking-widest">
            <span className="flex items-center gap-2">
              <span
                ref={tierLabelRef}
                className="text-on-surface font-semibold"
              >
                {lodWeights.tierLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>Color: {LENS_FOOTER_LABELS[colorLens]}</span>
            </span>
            <span className="hidden sm:inline">
              Open Starfield · 16:10 Plate
            </span>
          </div>
        </div>
      }
      inspector={
        <ConstellationInspector
          isDark={isDark}
          selectedStar={selectedStar}
          activeCluster={activeCluster}
          clustersGeometry={clustersGeometry}
          crossClusterBridges={crossClusterBridges}
          plotData={plotData}
          clusterNames={clusterNames}
          starById={starById}
          statusFilter={statusFilter}
          statusMatchedIds={statusMatchedIds}
          libraryId={libraryId}
          onClearStar={() => setSelectedStarId(null)}
          onResetView={handleResetView}
          onFocusCluster={focusOnCluster}
          onFocusStar={focusOnStar}
        />
      }
    />
  );
}
