import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Layers, Waves} from 'lucide-react';
import {useResolvedDarkTheme} from '../../hooks/useResolvedDarkTheme';
import {usePrefersReducedMotion} from '../../lib/motion';
import {TimelineValleyFallbackCanvas} from './TimelineValleyFallbackCanvas';
import {TimelineValleyOverlay} from './TimelineValleyOverlay';
import {
  TimelineValleyRenderer,
  type ValleyProjectedSceneAnchors,
} from './timelineValleyRenderer';
import {useValleyCamera} from './useValleyCamera';
import {
  formatYear,
  type ProjectedBookMarker,
  type ProjectedEraMarker,
  type ProjectedMarginTick,
  type ValleyCameraSnapshot,
  type ValleyGeometry,
} from './valleyTypes';

export interface ValleyNavigationRequest {
  type: 'era' | 'progress';
  clusterKey?: number;
  progress?: number;
  immediate?: boolean;
  nonce: number;
}

export interface TimelineValleyStageProps {
  geometry: ValleyGeometry;
  totalBooks: number;
  modeLabel: string;
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  highlightedBookId: string | null;
  activeSpanBridgeId: string | null;
  navigationRequest: ValleyNavigationRequest | null;
  onSelectCluster: (clusterKey: number | null) => void;
  onHoverCluster: (clusterKey: number | null) => void;
  onSelectBook: (bookId: string, clusterKey: number) => void;
  onShuffleArt?: () => void;
  onOpenMobileDirectory?: () => void;
  onCameraSnapshotChange?: (snapshot: ValleyCameraSnapshot) => void;
}

const SCROLL_TRAVEL_PER_ERA_PX = 430;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isJsdomEnvironment(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

function getStickyTopPx(): number {
  if (typeof window === 'undefined') {
    return 176;
  }
  return window.innerWidth >= 640 ? 176 : 160;
}

function canCreateWebGLContext(canvas: HTMLCanvasElement): boolean {
  if (isJsdomEnvironment()) {
    return false;
  }
  const attrs: WebGLContextAttributes = {
    antialias: true,
    alpha: false,
    depth: true,
    powerPreference: 'high-performance',
  };
  try {
    const gl = canvas.getContext('webgl2', attrs);
    return gl !== null;
  } catch {
    return false;
  }
}

function didAnchorsShiftSignificantly(
  prev: ValleyProjectedSceneAnchors,
  next: ValleyProjectedSceneAnchors,
): boolean {
  if (
    prev.eraMarkers.length !== next.eraMarkers.length ||
    prev.bookMarkers.length !== next.bookMarkers.length ||
    prev.marginTicks.length !== next.marginTicks.length
  ) {
    return true;
  }
  for (let i = 0; i < next.eraMarkers.length; i++) {
    const a = prev.eraMarkers[i];
    const b = next.eraMarkers[i];
    if (
      a.clusterKey !== b.clusterKey ||
      a.visible !== b.visible ||
      Math.abs(a.screenX - b.screenX) > 0.45 ||
      Math.abs(a.screenY - b.screenY) > 0.45
    ) {
      return true;
    }
  }
  for (let i = 0; i < next.bookMarkers.length; i++) {
    const a = prev.bookMarkers[i];
    const b = next.bookMarkers[i];
    if (
      a.slotId !== b.slotId ||
      Math.abs(a.screenX - b.screenX) > 0.45 ||
      Math.abs(a.screenY - b.screenY) > 0.45
    ) {
      return true;
    }
  }
  for (let i = 0; i < next.marginTicks.length; i++) {
    const a = prev.marginTicks[i];
    const b = next.marginTicks[i];
    if (
      a.key !== b.key ||
      a.isFocal !== b.isFocal ||
      Math.abs(a.screenY - b.screenY) > 0.65
    ) {
      return true;
    }
  }
  return false;
}

export function TimelineValleyStage({
  geometry,
  totalBooks,
  modeLabel,
  selectedClusterKey,
  hoveredClusterKey,
  highlightedBookId,
  activeSpanBridgeId,
  navigationRequest,
  onSelectCluster,
  onHoverCluster,
  onSelectBook,
  onShuffleArt,
  onOpenMobileDirectory,
  onCameraSnapshotChange,
}: TimelineValleyStageProps) {
  const isDark = useResolvedDarkTheme();
  const reducedMotion = usePrefersReducedMotion();

  const runwayRef = useRef<HTMLDivElement | null>(null);
  const stickyCardRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TimelineValleyRenderer | null>(null);

  const [viewportSize, setViewportSize] = useState<{
    width: number;
    height: number;
  }>({width: 960, height: 560});
  const [stageHeightPx, setStageHeightPx] = useState<number>(600);
  const [webglUnavailable, setWebglUnavailable] = useState<boolean>(() =>
    isJsdomEnvironment(),
  );
  const [hoveredBookId, setHoveredBookId] = useState<string | null>(null);
  const [hasInteracted, setHasInteracted] = useState<boolean>(false);

  const [projectedEras, setProjectedEras] = useState<ProjectedEraMarker[]>([]);
  const [projectedBooks, setProjectedBooks] = useState<ProjectedBookMarker[]>(
    [],
  );
  const [marginTicks, setMarginTicks] = useState<ProjectedMarginTick[]>([]);
  const lastCommittedAnchorsRef = useRef<ValleyProjectedSceneAnchors>({
    eraMarkers: [],
    bookMarkers: [],
    marginTicks: [],
    needsAnimation: false,
  });

  const {
    cameraRef,
    cameraSnapshot,
    lodWeights,
    glideToProgress,
    focusOnEra,
    resolveStepEraTarget,
    panByLateralDelta,
    zoomByFactor,
    resetVista,
    stepCameraPhysics,
  } = useValleyCamera({
    geometry,
    viewportSize,
    onSelectCluster,
  });

  const {sStart, sEnd} = useMemo(() => {
    if (geometry.eraNodes.length === 0) {
      return {sStart: 0.08, sEnd: 0.92};
    }
    return {
      sStart: geometry.eraNodes[0].s,
      sEnd: geometry.eraNodes[geometry.eraNodes.length - 1].s,
    };
  }, [geometry.eraNodes]);

  const scrollTravelPx = useMemo(() => {
    if (geometry.eraNodes.length <= 1) {
      return 0;
    }
    return Math.max(
      420,
      (geometry.eraNodes.length - 1) * SCROLL_TRAVEL_PER_ERA_PX,
    );
  }, [geometry.eraNodes.length]);

  const runwayHeightPx = stageHeightPx + scrollTravelPx;

  useEffect(() => {
    onCameraSnapshotChange?.(cameraSnapshot);
  }, [cameraSnapshot, onCameraSnapshotChange]);

  const demandWakeRef = useRef<() => void>(() => {});

  /**
   * Smoothly scrolls the page inside the vertical scroll runway so the 2.5D camera
   * glides directly to the target spline progress `targetS`.
   */
  const scrollWindowToProgress = useCallback(
    (targetS: number, immediate = false) => {
      glideToProgress(targetS, immediate);
      demandWakeRef.current();

      if (typeof window === 'undefined' || isJsdomEnvironment()) {
        return;
      }
      const runwayEl = runwayRef.current;
      const cardEl = stickyCardRef.current;
      if (!runwayEl || !cardEl) {
        return;
      }
      const scrollableDistance = runwayEl.offsetHeight - cardEl.offsetHeight;
      if (scrollableDistance <= 8) {
        return;
      }

      const span = Math.max(1e-5, sEnd - sStart);
      const frac = clamp((targetS - sStart) / span, 0, 1);
      const stickyTop = getStickyTopPx();
      const runwayDocTop =
        runwayEl.getBoundingClientRect().top + window.scrollY;
      const targetScrollY = Math.max(
        0,
        runwayDocTop - stickyTop + frac * scrollableDistance,
      );

      window.scrollTo({
        top: targetScrollY,
        behavior: immediate || reducedMotion ? 'auto' : 'smooth',
      });
    },
    [glideToProgress, reducedMotion, sEnd, sStart],
  );

  // Passive native vertical scroll -> spline progress driver (zero wheel hijacking)
  useEffect(() => {
    if (typeof window === 'undefined' || isJsdomEnvironment()) {
      return undefined;
    }

    const syncFromScroll = () => {
      const runwayEl = runwayRef.current;
      const cardEl = stickyCardRef.current;
      if (!runwayEl || !cardEl || geometry.eraNodes.length === 0) {
        return;
      }
      const scrollableDistance = runwayEl.offsetHeight - cardEl.offsetHeight;
      if (scrollableDistance <= 8) {
        glideToProgress(sStart, false);
        demandWakeRef.current();
        return;
      }

      const stickyTop = getStickyTopPx();
      const runwayRect = runwayEl.getBoundingClientRect();
      const scrolled = clamp(stickyTop - runwayRect.top, 0, scrollableDistance);
      if (scrolled > 36) {
        setHasInteracted(true);
      }
      const frac = scrolled / scrollableDistance;
      const mappedS = sStart + frac * (sEnd - sStart);
      cameraRef.current.targetS = mappedS;
      demandWakeRef.current();
    };

    syncFromScroll();
    window.addEventListener('scroll', syncFromScroll, {passive: true});
    window.addEventListener('resize', syncFromScroll, {passive: true});

    return () => {
      window.removeEventListener('scroll', syncFromScroll);
      window.removeEventListener('resize', syncFromScroll);
    };
  }, [geometry.eraNodes.length, glideToProgress, cameraRef, sEnd, sStart]);

  // Synchronize external navigation requests (Pinned Valley Profile Scrubber & Chronicle Directory)
  const lastHandledNonceRef = useRef<number>(-1);
  useEffect(() => {
    if (
      !navigationRequest ||
      navigationRequest.nonce === lastHandledNonceRef.current
    ) {
      return;
    }
    lastHandledNonceRef.current = navigationRequest.nonce;
    setHasInteracted(true);
    if (
      navigationRequest.type === 'era' &&
      navigationRequest.clusterKey !== undefined
    ) {
      const node = geometry.eraNodes.find(
        n => n.cluster.key === navigationRequest.clusterKey,
      );
      if (node) {
        focusOnEra(node.cluster.key);
        scrollWindowToProgress(node.s, Boolean(navigationRequest.immediate));
      }
    } else if (
      navigationRequest.type === 'progress' &&
      navigationRequest.progress !== undefined
    ) {
      scrollWindowToProgress(
        navigationRequest.progress,
        Boolean(navigationRequest.immediate),
      );
    }
  }, [
    navigationRequest,
    geometry.eraNodes,
    focusOnEra,
    scrollWindowToProgress,
  ]);

  useEffect(() => {
    const el = containerRef.current;
    const cardEl = stickyCardRef.current;
    if (!el) {
      return undefined;
    }
    const measure = () => {
      const w = Math.max(300, Math.floor(el.clientWidth || 960));
      const h = Math.max(320, Math.floor(el.clientHeight || 560));
      setViewportSize(prev =>
        prev.width === w && prev.height === h ? prev : {width: w, height: h},
      );
      if (cardEl && cardEl.offsetHeight > 200) {
        setStageHeightPx(prev =>
          Math.abs(prev - cardEl.offsetHeight) > 4 ? cardEl.offsetHeight : prev,
        );
      }
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      if (cardEl) {
        ro.observe(cardEl);
      }
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  const renderInputsRef = useRef({
    isDark,
    reducedMotion,
    selectedClusterKey,
    hoveredClusterKey,
    hoveredBookId,
    highlightedBookId,
    activeSpanBridgeId,
    viewportSize,
  });
  renderInputsRef.current = {
    isDark,
    reducedMotion,
    selectedClusterKey,
    hoveredClusterKey,
    hoveredBookId,
    highlightedBookId,
    activeSpanBridgeId,
    viewportSize,
  };

  const pointerRef = useRef<{
    isDragging: boolean;
    lastX: number;
    lastY: number;
    movedDistance: number;
    activePointers: Map<number, {x: number; y: number}>;
    lastPinchDist: number | null;
  }>({
    isDragging: false,
    lastX: 0,
    lastY: 0,
    movedDistance: 0,
    activePointers: new Map(),
    lastPinchDist: null,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || webglUnavailable) {
      return;
    }

    if (!canCreateWebGLContext(canvas)) {
      setWebglUnavailable(true);
      return;
    }

    let renderer: TimelineValleyRenderer | null = null;
    try {
      renderer = new TimelineValleyRenderer(canvas, () => {
        demandWakeRef.current();
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    rendererRef.current = renderer;

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglUnavailable(true);
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);

    return () => {
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      renderer?.dispose();
      if (rendererRef.current === renderer) {
        rendererRef.current = null;
      }
    };
  }, [webglUnavailable]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || webglUnavailable) {
      return;
    }
    renderer.setValleyGeometry(geometry, renderInputsRef.current.isDark);
    renderer.resize(
      renderInputsRef.current.viewportSize.width,
      renderInputsRef.current.viewportSize.height,
    );
    demandWakeRef.current();
  }, [geometry, webglUnavailable]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || webglUnavailable) {
      return;
    }
    renderer.resize(viewportSize.width, viewportSize.height);
    demandWakeRef.current();
  }, [viewportSize, webglUnavailable]);

  useEffect(() => {
    demandWakeRef.current();
  }, [
    isDark,
    reducedMotion,
    selectedClusterKey,
    hoveredClusterKey,
    hoveredBookId,
    highlightedBookId,
    activeSpanBridgeId,
  ]);

  useEffect(() => {
    if (webglUnavailable) {
      return;
    }

    let rafId: number | null = null;
    let isDisposed = false;
    const startTimeMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    const drawFrame = (nowMs: number) => {
      rafId = null;
      if (isDisposed) {
        return;
      }

      const cameraMoved = stepCameraPhysics(pointerRef.current.isDragging);
      const renderer = rendererRef.current;
      const live = renderInputsRef.current;

      let needsAnimation = false;
      if (renderer) {
        const projected = renderer.renderFrame({
          elapsedSec: (nowMs - startTimeMs) * 0.001,
          isDark: live.isDark,
          reducedMotion: live.reducedMotion,
          cam: cameraRef.current,
          selectedClusterKey: live.selectedClusterKey,
          hoveredClusterKey: live.hoveredClusterKey,
          hoveredBookId: live.hoveredBookId,
          highlightedBookId: live.highlightedBookId,
          width: live.viewportSize.width,
          height: live.viewportSize.height,
        });
        needsAnimation = projected.needsAnimation;

        if (
          didAnchorsShiftSignificantly(
            lastCommittedAnchorsRef.current,
            projected,
          )
        ) {
          lastCommittedAnchorsRef.current = projected;
          setProjectedEras(projected.eraMarkers);
          setProjectedBooks(projected.bookMarkers);
          setMarginTicks(projected.marginTicks);
        }
      }

      // True on-demand rendering: sleep completely at 0% idle GPU once scroll/hover settles
      const isTabVisible = typeof document === 'undefined' || !document.hidden;
      const shouldContinue = isTabVisible && (cameraMoved || needsAnimation);
      if (shouldContinue) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const wake = () => {
      if (!isDisposed && rafId === null) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    demandWakeRef.current = wake;
    wake();

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        wake();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      isDisposed = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [webglUnavailable, stepCameraPhysics, cameraRef]);

  useEffect(() => {
    if (!webglUnavailable) {
      return;
    }
    let rafId: number | null = null;
    let isDisposed = false;

    const stepFallback = () => {
      rafId = null;
      if (isDisposed) {
        return;
      }
      const moved = stepCameraPhysics(pointerRef.current.isDragging);
      if (moved) {
        rafId = requestAnimationFrame(stepFallback);
      }
    };

    const wake = () => {
      if (!isDisposed && rafId === null) {
        rafId = requestAnimationFrame(stepFallback);
      }
    };
    demandWakeRef.current = wake;
    wake();

    return () => {
      isDisposed = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [webglUnavailable, stepCameraPhysics]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) {
      return;
    }
    // Preserve native vertical swipe scrolling on touch devices
    if (e.pointerType === 'touch') {
      return;
    }
    const el = containerRef.current;
    if (!el) {
      return;
    }
    if (typeof el.setPointerCapture === 'function') {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events in tests
      }
    }

    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const ps = pointerRef.current;
    ps.activePointers.set(e.pointerId, {x: sx, y: sy});

    if (ps.activePointers.size === 1) {
      ps.isDragging = true;
      ps.lastX = sx;
      ps.lastY = sy;
      ps.movedDistance = 0;
      ps.lastPinchDist = null;
    } else if (ps.activePointers.size === 2) {
      const pts = Array.from(ps.activePointers.values());
      ps.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const ps = pointerRef.current;
    if (ps.activePointers.has(e.pointerId)) {
      ps.activePointers.set(e.pointerId, {x: sx, y: sy});
    }

    if (ps.activePointers.size === 2) {
      const pts = Array.from(ps.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (ps.lastPinchDist && ps.lastPinchDist > 10) {
        zoomByFactor(dist / ps.lastPinchDist);
        setHasInteracted(true);
        demandWakeRef.current();
      }
      ps.lastPinchDist = dist;
      ps.movedDistance += 10;
      return;
    }

    if (ps.isDragging && ps.activePointers.size === 1) {
      const dx = sx - ps.lastX;
      const dy = sy - ps.lastY;
      ps.lastX = sx;
      ps.lastY = sy;
      ps.movedDistance += Math.hypot(dx, dy);
      panByLateralDelta(dx);
      setHasInteracted(true);
      demandWakeRef.current();
      return;
    }

    const renderer = rendererRef.current;
    if (renderer && !webglUnavailable) {
      const hit = renderer.raycastBookAt(
        sx,
        sy,
        viewportSize.width,
        viewportSize.height,
      );
      const nextId = hit ? hit.bookId : null;
      if (nextId !== hoveredBookId) {
        setHoveredBookId(nextId);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = containerRef.current;
    if (
      el &&
      typeof el.hasPointerCapture === 'function' &&
      el.hasPointerCapture(e.pointerId)
    ) {
      el.releasePointerCapture(e.pointerId);
    }

    const rect = el?.getBoundingClientRect();
    const sx = rect ? e.clientX - rect.left : 0;
    const sy = rect ? e.clientY - rect.top : 0;

    const ps = pointerRef.current;
    ps.activePointers.delete(e.pointerId);
    if (ps.activePointers.size < 2) {
      ps.lastPinchDist = null;
    }
    if (ps.activePointers.size === 0) {
      ps.isDragging = false;
    }

    if (ps.movedDistance < 7 && rect) {
      const renderer = rendererRef.current;
      const hit =
        renderer && !webglUnavailable
          ? renderer.raycastBookAt(
              sx,
              sy,
              viewportSize.width,
              viewportSize.height,
            )
          : null;

      if (hit) {
        setHasInteracted(true);
        const eraNode = geometry.eraNodes.find(
          n => n.cluster.key === hit.clusterKey,
        );
        if (eraNode) {
          focusOnEra(
            hit.clusterKey,
            Math.max(cameraRef.current.targetZoom, 1.55),
          );
          scrollWindowToProgress(eraNode.s, false);
        }
        onSelectBook(hit.bookId, hit.clusterKey);
      } else if (selectedClusterKey !== null) {
        onSelectCluster(null);
      }
    }
    demandWakeRef.current();
  };

  // Only intercept pinch-to-zoom (ctrlKey + wheel) so vertical wheel always scrolls the page naturally
  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return undefined;
    }
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) {
        return;
      }
      e.preventDefault();
      setHasInteracted(true);
      const clampedDelta = clamp(e.deltaY, -160, 160);
      zoomByFactor(Math.exp(-clampedDelta * 0.0085));
      demandWakeRef.current();
    };

    el.addEventListener('wheel', onWheel, {passive: false});
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomByFactor]);

  const handleSelectEraFromOverlay = useCallback(
    (clusterKey: number) => {
      setHasInteracted(true);
      if (selectedClusterKey === clusterKey) {
        onSelectCluster(null);
      } else {
        onSelectCluster(clusterKey);
        const node = geometry.eraNodes.find(n => n.cluster.key === clusterKey);
        if (node) {
          focusOnEra(clusterKey);
          scrollWindowToProgress(node.s, false);
        }
      }
      demandWakeRef.current();
    },
    [
      selectedClusterKey,
      onSelectCluster,
      geometry.eraNodes,
      focusOnEra,
      scrollWindowToProgress,
    ],
  );

  const handleStepEra = useCallback(
    (direction: -1 | 1) => {
      setHasInteracted(true);
      const targetNode = resolveStepEraTarget(direction, selectedClusterKey);
      if (!targetNode) {
        return;
      }
      focusOnEra(targetNode.cluster.key);
      scrollWindowToProgress(targetNode.s, false);
      if (selectedClusterKey !== null) {
        onSelectCluster(targetNode.cluster.key);
      }
      demandWakeRef.current();
    },
    [
      resolveStepEraTarget,
      selectedClusterKey,
      focusOnEra,
      scrollWindowToProgress,
      onSelectCluster,
    ],
  );

  const handleZoomStep = useCallback(
    (factor: number) => {
      setHasInteracted(true);
      zoomByFactor(factor);
      demandWakeRef.current();
    },
    [zoomByFactor],
  );

  const handleResetVista = useCallback(() => {
    setHasInteracted(true);
    resetVista();
    scrollWindowToProgress(sStart, false);
    demandWakeRef.current();
  }, [resetVista, scrollWindowToProgress, sStart]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleStepEra(-1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleStepEra(1);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      handleZoomStep(1.32);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      handleZoomStep(1 / 1.32);
    } else if (e.key === '0') {
      e.preventDefault();
      handleResetVista();
    } else if (e.key === 'Escape' && selectedClusterKey !== null) {
      e.preventDefault();
      onSelectCluster(null);
    }
  };

  const handleFallbackProjected = useCallback(
    (markers: ProjectedEraMarker[]) => {
      setProjectedEras(markers);
    },
    [],
  );

  const zoomPercent = Math.round(cameraSnapshot.zoom * 100);

  return (
    <div
      ref={runwayRef}
      data-testid="timeline-scroll-runway"
      style={{minHeight: `${runwayHeightPx}px`}}
      className="relative w-full"
    >
      {/* Invisible vertical era anchors marking the scroll runway */}
      {geometry.eraNodes.length > 1 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
        >
          {geometry.eraNodes.map(node => {
            const frac =
              sEnd > sStart
                ? clamp((node.s - sStart) / (sEnd - sStart), 0, 1)
                : 0;
            const topPx = Math.round(frac * scrollTravelPx);
            return (
              <div
                key={`anchor-${node.cluster.key}`}
                data-era-anchor={node.cluster.key}
                style={{top: `${topPx}px`}}
                className="absolute left-0 w-px h-px"
              />
            );
          })}
        </div>
      )}

      {/* Sticky 2.5D Sculpted Paper Valley Cinema driven by natural vertical scroll */}
      <div
        ref={stickyCardRef}
        id="timeline-valley-stage"
        className="sticky top-[160px] sm:top-[176px] bento-card overflow-hidden h-[calc(100dvh-11rem)] sm:h-[calc(100dvh-12rem)] min-h-[430px] max-h-[820px] flex flex-col shadow-xs"
      >
        {/* Archival Cartouche Header Bar */}
        <div className="z-20 flex flex-wrap justify-between items-center gap-2 bg-surface-container-low/90 border-b border-outline-variant/60 px-3.5 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <Waves className="w-4 h-4 text-atlas shrink-0" aria-hidden="true" />
            <span className="text-xs font-sans font-medium text-on-surface truncate">
              Chronicle River
            </span>
            <span
              aria-hidden="true"
              className="text-outline-variant hidden sm:inline"
            >
              ·
            </span>
            <span className="text-xs font-sans text-on-surface-variant hidden sm:inline truncate">
              {modeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="font-mono tabular-nums text-[11px] text-on-surface-variant">
              {totalBooks} {totalBooks === 1 ? 'book' : 'books'} ·{' '}
              {geometry.eraNodes.length}{' '}
              {geometry.eraNodes.length === 1 ? 'era' : 'eras'}
            </span>
            {onOpenMobileDirectory && (
              <button
                type="button"
                onClick={onOpenMobileDirectory}
                aria-label="Open era directory"
                className="lg:hidden inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-sans font-semibold bg-surface border border-outline-variant/70 text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
              >
                <Layers
                  className="w-3.5 h-3.5 text-tertiary"
                  aria-hidden="true"
                />
                <span>Eras</span>
              </button>
            )}
          </div>
        </div>

        {/* Interactive 2.5D WebGL Paper Valley & Accessible DOM Semantic Overlay */}
        <div
          ref={containerRef}
          role="region"
          tabIndex={0}
          aria-label="Interactive Chronicle River Timeline"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleKeyDown}
          className={`relative flex-1 w-full overflow-hidden bg-background select-none touch-pan-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-tertiary/55 ${
            hoveredBookId
              ? 'cursor-pointer'
              : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          {webglUnavailable ? (
            <TimelineValleyFallbackCanvas
              geometry={geometry}
              cam={cameraSnapshot}
              width={viewportSize.width}
              height={viewportSize.height}
              isDark={isDark}
              selectedClusterKey={selectedClusterKey}
              hoveredClusterKey={hoveredClusterKey}
              onProjectedMarkers={handleFallbackProjected}
            />
          ) : (
            <canvas
              ref={canvasRef}
              data-testid="timeline-valley-webgl-canvas"
              className="w-full h-full block"
              aria-hidden="true"
            />
          )}

          <TimelineValleyOverlay
            eraNodes={geometry.eraNodes}
            bookSlots={geometry.bookSlots}
            projectedEras={projectedEras}
            projectedBooks={projectedBooks}
            marginTicks={marginTicks}
            lodWeights={lodWeights}
            focalEraKey={cameraSnapshot.focalEraKey}
            selectedClusterKey={selectedClusterKey}
            hoveredClusterKey={hoveredClusterKey}
            hoveredBookId={hoveredBookId}
            highlightedBookId={highlightedBookId}
            hasInteracted={hasInteracted}
            onSelectCluster={handleSelectEraFromOverlay}
            onHoverCluster={onHoverCluster}
            onStepEra={handleStepEra}
            onZoomStep={handleZoomStep}
            onResetVista={handleResetVista}
            onShuffleArt={onShuffleArt}
          />
        </div>

        {/* Cartographic Scale & LOD Footer */}
        <div className="z-20 px-4 py-2 border-t border-outline-variant/60 bg-surface-container-low/80 flex justify-between items-center font-mono tabular-nums text-[10px] text-on-surface-variant uppercase tracking-widest">
          <span className="flex items-center gap-2">
            <span className="text-on-surface font-semibold">
              {lodWeights.tierLabel}
            </span>
            {cameraSnapshot.focalYear !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatYear(cameraSnapshot.focalYear)}</span>
              </>
            )}
            <span aria-hidden="true" className="hidden sm:inline">
              ·
            </span>
            <span className="hidden sm:inline">{zoomPercent}%</span>
          </span>
          <span className="hidden sm:inline">
            {geometry.earliestYear !== null && geometry.latestYear !== null
              ? `${formatYear(geometry.earliestYear)} → ${formatYear(geometry.latestYear)}`
              : ''}
          </span>
        </div>
      </div>
    </div>
  );
}
