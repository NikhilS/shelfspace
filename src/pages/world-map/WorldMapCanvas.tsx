import type React from 'react';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {Compass, Layers, Maximize2, ZoomIn, ZoomOut} from 'lucide-react';
import {Button} from '../../components/ui/button';
import {CartographyCompassIllustration} from '../../components/ui/empty-state-illustrations';
import {BookLoader} from '../../components/ui/loader';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {usePanZoomCamera} from '../../hooks/usePanZoomCamera';
import type {
  FlattenedLocationPin,
  MapCluster,
  MapSemanticLevel,
  WorldMapMode,
} from './types';
import {
  ATLAS_STAGE_HEIGHT,
  ATLAS_STAGE_WIDTH,
  computeScaleClusters,
  FALLBACK_DETAIL_ZOOM_THRESHOLD,
  formatClusterTitle,
  formatPinDisplayName,
  mapAtlasZoomToClusterLevel,
  projectGeoToAtlas,
} from './worldMapMath';
import {ArchivalWorldMapSvg} from './ArchivalWorldMapSvg';

const LazyWorldMapLibreStage = lazy(() =>
  import('./WorldMapLibreStage').then(m => ({default: m.WorldMapLibreStage})),
);

function detectWebGlSupport(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (
    typeof navigator !== 'undefined' &&
    /jsdom/i.test(navigator.userAgent || '')
  ) {
    return false;
  }
  if (typeof WebGLRenderingContext === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

export interface WorldMapFocusTarget {
  lat: number;
  lng: number;
  zoom?: number;
  bounds?: [[number, number], [number, number]];
  nonce: number;
}

interface WorldMapCanvasProps {
  isBooksLoading: boolean;
  filteredCountryPins: FlattenedLocationPin[];
  filteredDetailPins: FlattenedLocationPin[];
  selectedCluster: MapCluster | null;
  selectedSinglePin: FlattenedLocationPin | null;
  activeTab: WorldMapMode;
  focusTarget?: WorldMapFocusTarget | null;
  hasActiveFilter?: boolean;
  onResetFilters?: () => void;
  onOpenMobileInsights?: () => void;
  onSelectCluster: (
    cluster: MapCluster,
    singlePin: FlattenedLocationPin | null,
  ) => void;
  onMapClick: () => void;
}

const MIN_ATLAS_ZOOM = 1;
const MAX_ATLAS_ZOOM = 10;

export function WorldMapCanvas({
  isBooksLoading,
  filteredCountryPins,
  filteredDetailPins,
  selectedCluster,
  selectedSinglePin,
  activeTab,
  focusTarget = null,
  hasActiveFilter = false,
  onResetFilters,
  onOpenMobileInsights,
  onSelectCluster,
  onMapClick,
}: WorldMapCanvasProps) {
  const isOnline = useOnlineStatus();
  const [vectorMapUnavailable, setVectorMapUnavailable] = useState(
    () => !detectWebGlSupport(),
  );
  const useVectorMap = isOnline && !vectorMapUnavailable;

  if (isBooksLoading) {
    return (
      <div
        className="bento-card overflow-hidden h-[66dvh] min-h-[420px] sm:h-[72dvh] lg:h-[calc(100dvh-8.5rem)] lg:min-h-[540px] max-h-[900px] flex flex-col"
        id="map-interaction-stage"
      >
        <div className="w-full h-full flex flex-col items-center justify-center p-8">
          <BookLoader size="lg" className="mb-4" />
          <p className="text-on-surface-variant text-sm font-sans font-medium">
            Charting literary geographies...
          </p>
        </div>
      </div>
    );
  }

  if (useVectorMap) {
    return (
      <div
        className="bento-card overflow-hidden h-[66dvh] min-h-[420px] sm:h-[72dvh] lg:h-[calc(100dvh-8.5rem)] lg:min-h-[540px] max-h-[900px] flex flex-col"
        id="map-interaction-stage"
      >
        <Suspense
          fallback={
            <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-surface-container-low">
              <BookLoader size="lg" className="mb-4" />
              <p className="text-on-surface-variant text-sm font-sans font-medium">
                Opening world atlas...
              </p>
            </div>
          }
        >
          <LazyWorldMapLibreStage
            filteredCountryPins={filteredCountryPins}
            filteredDetailPins={filteredDetailPins}
            selectedCluster={selectedCluster}
            selectedSinglePin={selectedSinglePin}
            activeTab={activeTab}
            focusTarget={focusTarget}
            hasActiveFilter={hasActiveFilter}
            onResetFilters={onResetFilters}
            onOpenMobileInsights={onOpenMobileInsights}
            onSelectCluster={onSelectCluster}
            onMapClick={onMapClick}
            onFatalMapError={() => setVectorMapUnavailable(true)}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <ArchivalFallbackAtlasCanvas
      isBooksLoading={false}
      filteredCountryPins={filteredCountryPins}
      filteredDetailPins={filteredDetailPins}
      selectedCluster={selectedCluster}
      selectedSinglePin={selectedSinglePin}
      activeTab={activeTab}
      focusTarget={focusTarget}
      hasActiveFilter={hasActiveFilter}
      onResetFilters={onResetFilters}
      onOpenMobileInsights={onOpenMobileInsights}
      onSelectCluster={onSelectCluster}
      onMapClick={onMapClick}
    />
  );
}

function ArchivalFallbackAtlasCanvas({
  isBooksLoading,
  filteredCountryPins,
  filteredDetailPins,
  selectedCluster,
  selectedSinglePin,
  activeTab,
  focusTarget = null,
  hasActiveFilter = false,
  onResetFilters,
  onOpenMobileInsights,
  onSelectCluster,
  onMapClick,
}: WorldMapCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageTransformRef = useRef<HTMLDivElement | null>(null);
  const zoomReadoutRef = useRef<HTMLSpanElement | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({width: 820, height: 460});

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const measure = () => {
      const w = Math.max(300, Math.floor(el.clientWidth));
      const h = Math.max(260, Math.floor(el.clientHeight));
      setViewportSize(prev =>
        prev.width === w && prev.height === h ? prev : {width: w, height: h},
      );
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitScale = useMemo(
    () =>
      Math.min(
        viewportSize.width / ATLAS_STAGE_WIDTH,
        viewportSize.height / ATLAS_STAGE_HEIGHT,
      ),
    [viewportSize],
  );

  const clampAtlasBounds = useCallback((x: number, y: number, zoom: number) => {
    const maxOffsetX = Math.max(
      0,
      (ATLAS_STAGE_WIDTH * (zoom - 1)) / (2 * zoom) + 80,
    );
    const maxOffsetY = Math.max(
      0,
      (ATLAS_STAGE_HEIGHT * (zoom - 1)) / (2 * zoom) + 60,
    );
    return {
      x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
      y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
    };
  }, []);

  const {
    cameraRef,
    cameraSnapshot,
    triggerRenderRef,
    clampZoom,
    setTarget,
    panByWorldDelta,
    stepZoom,
    stopVelocity,
    stepPhysics,
  } = usePanZoomCamera({
    minZoom: MIN_ATLAS_ZOOM,
    maxZoom: MAX_ATLAS_ZOOM,
    initialX: 0,
    initialY: 0,
    initialZoom: 1,
    clampTarget: clampAtlasBounds,
    getDiscreteKey: mapAtlasZoomToClusterLevel,
  });

  const pointerStateRef = useRef<{
    isDragging: boolean;
    lastX: number;
    lastY: number;
    movedDistance: number;
    activePointers: Map<number, {x: number; y: number}>;
    lastPinchDist: number | null;
    lastPinchCenter: {x: number; y: number} | null;
  }>({
    isDragging: false,
    lastX: 0,
    lastY: 0,
    movedDistance: 0,
    activePointers: new Map(),
    lastPinchDist: null,
    lastPinchCenter: null,
  });

  const screenToStage = useCallback(
    (
      sx: number,
      sy: number,
      cam: {x: number; y: number; zoom: number},
    ): {x: number; y: number} => {
      const totalScale = Math.max(1e-6, fitScale * cam.zoom);
      return {
        x: cam.x + (sx - viewportSize.width * 0.5) / totalScale,
        y: cam.y + (sy - viewportSize.height * 0.5) / totalScale,
      };
    },
    [fitScale, viewportSize],
  );

  const zoomAtScreenPoint = useCallback(
    (sx: number, sy: number, multiplier: number) => {
      const cam = cameraRef.current;
      const worldBefore = screenToStage(sx, sy, cam);
      const nextZoom = clampZoom(cam.targetZoom * multiplier);
      const nextTotalScale = Math.max(1e-6, fitScale * nextZoom);
      const nextX =
        worldBefore.x - (sx - viewportSize.width * 0.5) / nextTotalScale;
      const nextY =
        worldBefore.y - (sy - viewportSize.height * 0.5) / nextTotalScale;
      setTarget(nextX, nextY, nextZoom);
    },
    [cameraRef, clampZoom, fitScale, screenToStage, setTarget, viewportSize],
  );

  // Smooth fly-to when user clicks a Top Literary Capital or search match from inspector
  useEffect(() => {
    if (!focusTarget) {
      return;
    }
    const projected = projectGeoToAtlas(focusTarget.lat, focusTarget.lng);
    const stageCenterX = projected.x - ATLAS_STAGE_WIDTH * 0.5;
    const stageCenterY = projected.y - ATLAS_STAGE_HEIGHT * 0.5;
    setTarget(
      stageCenterX,
      stageCenterY,
      Math.max(cameraRef.current.targetZoom, focusTarget.zoom ?? 3.6),
    );
  }, [focusTarget, cameraRef, setTarget]);

  // Persistent rAF loop driving GPU `translate3d + scale` on stage with 0 React commits during pan/zoom
  useEffect(() => {
    let isDisposed = false;

    const applyTransform = () => {
      const cam = cameraRef.current;
      const stageEl = stageTransformRef.current;
      if (stageEl) {
        const totalScale = fitScale * cam.zoom;
        const tx = -cam.x * totalScale;
        const ty = -cam.y * totalScale;
        stageEl.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${totalScale.toFixed(4)})`;
      }
      if (zoomReadoutRef.current) {
        zoomReadoutRef.current.textContent = `${Math.round(cam.zoom * 100)}%`;
      }
    };

    const drawFrame = () => {
      if (isDisposed) {
        return;
      }
      const isMoving = stepPhysics(pointerStateRef.current.isDragging);
      applyTransform();
      if (isMoving) {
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
    applyTransform();

    return () => {
      isDisposed = true;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [cameraRef, fitScale, stepPhysics, triggerRenderRef]);

  // Non-passive wheel zoom anchored beneath cursor
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) {
      return undefined;
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const sensitivity = e.ctrlKey ? 0.008 : 0.0024;
      const clampedDelta = Math.max(-160, Math.min(160, e.deltaY));
      const multiplier = Math.exp(-clampedDelta * sensitivity);
      zoomAtScreenPoint(sx, sy, multiplier);
    };

    el.addEventListener('wheel', onWheel, {passive: false});
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAtScreenPoint]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button')) {
      return;
    }
    const el = viewportRef.current;
    if (!el) {
      return;
    }
    if (typeof el.setPointerCapture === 'function') {
      el.setPointerCapture(e.pointerId);
    }

    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const ps = pointerStateRef.current;
    ps.activePointers.set(e.pointerId, {x: sx, y: sy});
    stopVelocity();

    if (ps.activePointers.size === 1) {
      ps.isDragging = true;
      ps.lastX = sx;
      ps.lastY = sy;
      ps.movedDistance = 0;
      ps.lastPinchDist = null;
      ps.lastPinchCenter = null;
    } else if (ps.activePointers.size === 2) {
      const pts = Array.from(ps.activePointers.values());
      ps.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      ps.lastPinchCenter = {
        x: (pts[0].x + pts[1].x) * 0.5,
        y: (pts[0].y + pts[1].y) * 0.5,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (!el) {
      return;
    }
    const ps = pointerStateRef.current;
    if (!ps.activePointers.has(e.pointerId)) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    ps.activePointers.set(e.pointerId, {x: sx, y: sy});

    if (ps.activePointers.size === 2) {
      const pts = Array.from(ps.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const center = {
        x: (pts[0].x + pts[1].x) * 0.5,
        y: (pts[0].y + pts[1].y) * 0.5,
      };
      if (ps.lastPinchDist && ps.lastPinchDist > 10 && ps.lastPinchCenter) {
        const ratio = dist / ps.lastPinchDist;
        const cam = cameraRef.current;
        const anchor = screenToStage(
          ps.lastPinchCenter.x,
          ps.lastPinchCenter.y,
          cam,
        );
        const nextZoom = clampZoom(cam.zoom * ratio);
        const nextScale = Math.max(1e-6, fitScale * nextZoom);
        const bounded = clampAtlasBounds(
          anchor.x - (center.x - viewportSize.width * 0.5) / nextScale,
          anchor.y - (center.y - viewportSize.height * 0.5) / nextScale,
          nextZoom,
        );
        cam.zoom = nextZoom;
        cam.targetZoom = nextZoom;
        cam.x = bounded.x;
        cam.targetX = bounded.x;
        cam.y = bounded.y;
        cam.targetY = bounded.y;
        triggerRenderRef.current();
      }
      ps.lastPinchDist = dist;
      ps.lastPinchCenter = center;
      ps.movedDistance += 10;
      return;
    }

    if (ps.isDragging && ps.activePointers.size === 1) {
      const dx = sx - ps.lastX;
      const dy = sy - ps.lastY;
      ps.lastX = sx;
      ps.lastY = sy;
      ps.movedDistance += Math.hypot(dx, dy);

      const totalScale = Math.max(1e-6, fitScale * cameraRef.current.zoom);
      panByWorldDelta(-dx / totalScale, -dy / totalScale, true);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current;
    if (
      el &&
      typeof el.hasPointerCapture === 'function' &&
      el.hasPointerCapture(e.pointerId)
    ) {
      el.releasePointerCapture(e.pointerId);
    }

    const ps = pointerStateRef.current;
    ps.activePointers.delete(e.pointerId);
    if (ps.activePointers.size < 2) {
      ps.lastPinchDist = null;
      ps.lastPinchCenter = null;
    }
    if (ps.activePointers.size === 0) {
      ps.isDragging = false;
      if (ps.movedDistance < 6) {
        stopVelocity();
        onMapClick();
      } else {
        triggerRenderRef.current();
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button')) {
      return;
    }
    const el = viewportRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    zoomAtScreenPoint(e.clientX - rect.left, e.clientY - rect.top, 1.8);
  };

  const handleViewportKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(1.4);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        stepZoom(0.72);
        return;
      }
      if (e.key === '0' || e.key === 'Escape') {
        e.preventDefault();
        setTarget(0, 0, 1);
        onMapClick();
        return;
      }
      const panStep = 65 / Math.max(1, cameraRef.current.zoom);
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        panByWorldDelta(-panStep, 0, false);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        panByWorldDelta(panStep, 0, false);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        panByWorldDelta(0, -panStep, false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        panByWorldDelta(0, panStep, false);
      }
    },
    [cameraRef, onMapClick, panByWorldDelta, setTarget, stepZoom],
  );

  const clusterZoomLevel = useMemo(
    () => mapAtlasZoomToClusterLevel(cameraSnapshot.zoom),
    [cameraSnapshot.zoom],
  );

  const semanticLevel: MapSemanticLevel =
    cameraSnapshot.zoom >= FALLBACK_DETAIL_ZOOM_THRESHOLD
      ? 'detail'
      : 'country';

  const activePins =
    activeTab === 'heat' || semanticLevel === 'detail'
      ? filteredDetailPins
      : filteredCountryPins;

  const clusters = useMemo(
    () => computeScaleClusters(activePins, clusterZoomLevel, semanticLevel),
    [activePins, clusterZoomLevel, semanticLevel],
  );

  const handleClusterMarkerClick = (cluster: MapCluster) => {
    const singlePin = cluster.pins.length === 1 ? cluster.pins[0] : null;
    onSelectCluster(cluster, singlePin);

    // If a cluster aggregates multiple distinct places and we're not fully zoomed in,
    // smoothly zoom deeper so the reader can resolve individual cities.
    const distinctPlaces = new Set(
      cluster.pins.map(p => `${p.countryCode}:${p.name.trim().toLowerCase()}`),
    ).size;
    if (distinctPlaces > 1 && cameraRef.current.targetZoom < 6.5) {
      const projected = projectGeoToAtlas(
        cluster.center.lat,
        cluster.center.lng,
      );
      setTarget(
        projected.x - ATLAS_STAGE_WIDTH * 0.5,
        projected.y - ATLAS_STAGE_HEIGHT * 0.5,
        Math.min(
          MAX_ATLAS_ZOOM,
          Math.max(3.2, cameraRef.current.targetZoom * 1.85),
        ),
      );
    }
  };

  // Inverse scale so markers stay crisp and comfortable to tap across 1x..10x zoom
  const markerCompensationScale = Math.max(
    0.16,
    1 / Math.max(1, Math.pow(cameraSnapshot.zoom, 0.82)),
  );

  const uniqueBookCount = useMemo(
    () => new Set(filteredCountryPins.map(p => p.book.id)).size,
    [filteredCountryPins],
  );

  return (
    <div
      className="bento-card overflow-hidden h-[66dvh] min-h-[420px] sm:h-[72dvh] lg:h-[calc(100dvh-8.5rem)] lg:min-h-[540px] max-h-[900px] flex flex-col"
      id="map-interaction-stage"
    >
      {isBooksLoading ? (
        <div className="w-full h-full flex flex-col items-center justify-center p-8">
          <BookLoader size="lg" className="mb-4" />
          <p className="text-on-surface-variant text-sm font-sans font-medium">
            Charting literary geographies...
          </p>
        </div>
      ) : (
        <div className="relative w-full h-full bg-surface flex flex-col justify-between overflow-hidden select-none">
          {/* Clean Archival Cartouche Header Bar */}
          <div className="z-20 flex flex-wrap justify-between items-center gap-2 bg-surface-container-low/90 border-b border-outline-variant/60 px-3.5 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <Compass
                className="w-4 h-4 text-tertiary shrink-0"
                aria-hidden="true"
              />
              <span className="text-xs font-sans font-medium text-on-surface truncate">
                Literary World Atlas
              </span>
              <span
                aria-hidden="true"
                className="text-outline-variant hidden sm:inline"
              >
                ·
              </span>
              <span className="text-xs font-sans text-on-surface-variant hidden sm:inline truncate">
                Drag to pan, scroll or pinch to zoom, click pins to inspect
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <div className="flex items-center gap-1 font-mono tabular-nums text-[11px] text-on-surface-variant">
                <span>{clusters.length}</span>
                <span>{clusters.length === 1 ? 'marker' : 'markers'}</span>
              </div>
              {onOpenMobileInsights && (
                <button
                  type="button"
                  onClick={onOpenMobileInsights}
                  data-testid="world-map-mobile-insights-btn"
                  aria-label="Open atlas insights"
                  className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[30px] [@media(pointer:coarse)]:min-h-[38px] rounded-lg text-xs font-sans font-semibold bg-surface border border-outline-variant/70 text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
                >
                  <Layers
                    className="w-3.5 h-3.5 text-tertiary"
                    aria-hidden="true"
                  />
                  <span>Insights</span>
                </button>
              )}
            </div>
          </div>

          {/* Aspect-Ratio-Preserving Pan/Zoom Equirectangular Atlas Stage */}
          <div
            ref={viewportRef}
            role="region"
            tabIndex={0}
            aria-label={`Interactive literary world atlas with ${filteredDetailPins.length} mapped settings across ${uniqueBookCount} books`}
            aria-describedby="world-atlas-instructions"
            onKeyDown={handleViewportKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            className="relative flex-1 w-full overflow-hidden bg-surface-container-lowest touch-none cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60 flex items-center justify-center"
          >
            <p id="world-atlas-instructions" className="sr-only">
              Drag to pan the world atlas, scroll or press Plus and Minus to
              zoom, Arrow keys to pan, and 0 or Escape to fit the whole world.
            </p>

            {/* Exact 2:1 (1000x500) Vector Stage — GPU translate3d + scale preserves aspect ratio */}
            <div
              ref={stageTransformRef}
              className="relative shrink-0 origin-center will-change-transform"
              style={{
                width: `${ATLAS_STAGE_WIDTH}px`,
                height: `${ATLAS_STAGE_HEIGHT}px`,
              }}
            >
              <ArchivalWorldMapSvg className="w-full h-full block" />

              {activePins.length > 0 &&
                clusters.map(cluster => {
                  const projected = projectGeoToAtlas(
                    cluster.center.lat,
                    cluster.center.lng,
                  );
                  const clusterTitle = formatClusterTitle(cluster);
                  const uniqueClusterBooks = new Set(
                    cluster.pins.map(p => p.book.id),
                  ).size;
                  const isMulti = cluster.pins.length > 1;
                  const singlePin = isMulti ? null : cluster.pins[0];

                  const isSelected =
                    selectedCluster?.id === cluster.id ||
                    (Boolean(singlePin) &&
                      selectedSinglePin?.name === singlePin?.name &&
                      selectedSinglePin?.countryCode ===
                        singlePin?.countryCode &&
                      selectedSinglePin?.book.id === singlePin?.book.id);

                  const isHeatMode = activeTab === 'heat';
                  const heatRadiusPx = Math.round(
                    26 + Math.log2(cluster.pins.length + 1) * 18,
                  );

                  return (
                    <button
                      key={cluster.id}
                      type="button"
                      data-testid="map-marker"
                      data-semantic-level={semanticLevel}
                      onClick={e => {
                        e.stopPropagation();
                        handleClusterMarkerClick(cluster);
                      }}
                      aria-label={
                        singlePin
                          ? `${formatPinDisplayName(singlePin)} — ${singlePin.book.title}`
                          : `${clusterTitle} (${uniqueClusterBooks} ${uniqueClusterBooks === 1 ? 'book' : 'books'})`
                      }
                      className={`absolute group/pin -translate-x-1/2 -translate-y-1/2 p-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70 rounded-full ${
                        isSelected ? 'z-30' : 'hover:z-20 z-10'
                      }`}
                      style={{
                        left: `${(projected.x / ATLAS_STAGE_WIDTH) * 100}%`,
                        top: `${(projected.y / ATLAS_STAGE_HEIGHT) * 100}%`,
                        transform: `translate(-50%, -50%) scale(${markerCompensationScale.toFixed(3)})`,
                      }}
                    >
                      <div className="relative flex items-center justify-center">
                        {isHeatMode ? (
                          <>
                            <div
                              aria-hidden="true"
                              className="absolute rounded-full bg-tertiary/16 dark:bg-tertiary/22 pointer-events-none"
                              style={{
                                width: `${heatRadiusPx * 1.5}px`,
                                height: `${heatRadiusPx * 1.5}px`,
                              }}
                            />
                            <div
                              aria-hidden="true"
                              className="absolute rounded-full bg-tertiary/28 dark:bg-tertiary/36 pointer-events-none"
                              style={{
                                width: `${heatRadiusPx}px`,
                                height: `${heatRadiusPx}px`,
                              }}
                            />
                            <div
                              className={`relative rounded-full border border-surface shadow-xs flex items-center justify-center font-mono tabular-nums text-[10px] font-bold text-on-primary transition-transform ${
                                isMulti
                                  ? 'min-w-6 h-6 px-1.5 bg-tertiary'
                                  : 'w-3.5 h-3.5 bg-tertiary/95'
                              } ${isSelected ? 'scale-120 ring-2 ring-tertiary/50' : ''}`}
                            >
                              {isMulti ? uniqueClusterBooks : null}
                            </div>
                          </>
                        ) : isMulti ? (
                          <div
                            className={`relative min-w-7 h-7 px-1.5 rounded-full border-2 border-surface shadow-sm flex items-center justify-center font-mono tabular-nums text-[11px] font-bold transition-transform ${
                              isSelected
                                ? 'bg-tertiary text-on-primary scale-115 ring-4 ring-tertiary/25'
                                : 'bg-primary text-on-primary group-hover/pin:bg-tertiary group-hover/pin:scale-110'
                            }`}
                          >
                            {uniqueClusterBooks}
                          </div>
                        ) : (
                          <>
                            <div
                              aria-hidden="true"
                              className={`absolute w-7 h-7 rounded-full transition-colors ${
                                isSelected
                                  ? 'bg-tertiary/30 ring-1 ring-tertiary/50'
                                  : 'bg-primary/15 group-hover/pin:bg-tertiary/22'
                              }`}
                            />
                            <div
                              className={`w-3.5 h-3.5 rounded-full border-[1.5px] border-surface shadow-sm transition-transform ${
                                isSelected
                                  ? 'bg-tertiary scale-120'
                                  : 'bg-primary group-hover/pin:bg-tertiary group-hover/pin:scale-110'
                              }`}
                            />
                          </>
                        )}

                        <div className="pointer-events-none opacity-0 group-hover/pin:opacity-100 group-focus-visible/pin:opacity-100 absolute bottom-full mb-2 bg-surface text-on-surface rounded-lg px-2.5 py-1.5 text-xs font-sans leading-snug whitespace-nowrap shadow-elevation-3 z-30 transition-opacity border border-outline-variant/80 text-left">
                          <span className="font-semibold text-tertiary block">
                            {clusterTitle}
                          </span>
                          <span className="font-display text-on-surface-variant block mt-0.5 max-w-[180px] truncate">
                            {singlePin
                              ? singlePin.book.title
                              : `${uniqueClusterBooks} ${uniqueClusterBooks === 1 ? 'book' : 'books'} · click to explore`}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
            </div>

            {/* Empty State Overlay */}
            {filteredCountryPins.length === 0 && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 sm:p-8 bg-surface/82 backdrop-blur-[2px]">
                <div className="w-32 h-24 rounded-2xl bg-surface-container-low/85 border border-outline-variant/50 flex items-center justify-center mb-3.5 shadow-2xs">
                  <CartographyCompassIllustration className="w-28 h-20" />
                </div>
                <span className="metadata-eyebrow text-tertiary mb-1">
                  Literary Cartography
                </span>
                <h4 className="font-display text-lg font-bold tracking-tight text-on-surface text-balance">
                  {hasActiveFilter
                    ? 'No Places Match Your Filters'
                    : 'No Places Mapped Yet'}
                </h4>
                <p className="text-xs text-on-surface-variant max-w-sm mt-1 leading-relaxed font-sans text-pretty">
                  {hasActiveFilter
                    ? 'Try clearing your search term, genre, or reading status filter.'
                    : 'Add books with real-world settings or run geographic mapping below to see them pinned on the atlas.'}
                </p>
                {hasActiveFilter && onResetFilters && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={e => {
                      e.stopPropagation();
                      onResetFilters();
                    }}
                    className="mt-4 rounded-xl min-h-[36px] [@media(pointer:coarse)]:min-h-[44px]"
                  >
                    Reset Filters
                  </Button>
                )}
              </div>
            )}

            {/* Floating Atlas Zoom & Fit HUD Bar */}
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-surface/95 backdrop-blur-sm border border-outline-variant/80 shadow-sm text-on-surface max-w-[calc(100%-1.5rem)]">
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  stepZoom(0.72);
                }}
                aria-label="Zoom out world map"
                title="Zoom out"
                className="min-w-[34px] min-h-[34px] [@media(pointer:coarse)]:min-w-[40px] [@media(pointer:coarse)]:min-h-[40px] inline-flex items-center justify-center rounded-lg hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>

              <span
                ref={zoomReadoutRef}
                className="font-mono tabular-nums text-xs font-semibold min-w-[3rem] text-center"
              >
                {Math.round(cameraSnapshot.zoom * 100)}%
              </span>

              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  stepZoom(1.4);
                }}
                aria-label="Zoom in world map"
                title="Zoom in"
                className="min-w-[34px] min-h-[34px] [@media(pointer:coarse)]:min-w-[40px] [@media(pointer:coarse)]:min-h-[40px] inline-flex items-center justify-center rounded-lg hover:bg-surface-container text-on-surface transition-colors cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setTarget(0, 0, 1);
                }}
                aria-label="Fit entire world"
                title="Fit entire world"
                className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] [@media(pointer:coarse)]:min-h-[40px] rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant/50 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ml-0.5"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Fit World</span>
              </button>
            </div>
          </div>

          {/* Cartographic Scale & Projection Footer */}
          <div className="z-20 px-4 py-2 border-t border-outline-variant/60 bg-surface-container-low/80 flex justify-between items-center gap-2 font-mono tabular-nums text-[10px] text-on-surface-variant uppercase tracking-widest">
            <span className="truncate">
              Plotted Settings: {filteredDetailPins.length} ({uniqueBookCount}{' '}
              {uniqueBookCount === 1 ? 'book' : 'books'})
            </span>
            <span className="hidden sm:inline shrink-0">
              Equirectangular · 2:1 Aspect · 80°N–60°S
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
