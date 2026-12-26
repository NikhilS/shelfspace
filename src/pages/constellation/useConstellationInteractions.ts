import type React from 'react';
import {useCallback, useEffect, useRef} from 'react';
import type {ScatterPoint} from '../../hooks/useConstellationData';
import type {Point2D} from '../../lib/clustering';
import type {SpatialGridIndex} from './spatialIndex';
import type {CameraState} from './types';

export interface PointerGestureState {
  isDragging: boolean;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  movedDistance: number;
  activePointers: Map<number, {x: number; y: number}>;
  lastPinchDist: number | null;
  lastPinchCenter: Point2D | null;
}

export interface UseConstellationInteractionsParams {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  cameraRef: React.MutableRefObject<CameraState>;
  triggerRenderRef: React.MutableRefObject<() => void>;
  viewportSize: {width: number; height: number};
  plotData: ScatterPoint[];
  spatialIndex: SpatialGridIndex;
  selectedStarId: string | null;
  selectedStar: ScatterPoint | null;
  activeClusterId: number | null;
  hoveredStarId: string | null;
  setSelectedStarId: (id: string | null) => void;
  setActiveClusterId: (id: number | null) => void;
  setHoveredStarId: (id: string | null) => void;
  setIsMobileSheetOpen: (open: boolean) => void;
  getBaseScale: (width: number, height: number) => number;
  screenToWorld: (
    sx: number,
    sy: number,
    cam: {x: number; y: number; zoom: number},
    width: number,
    height: number,
  ) => Point2D;
  focusOnStar: (star: ScatterPoint, targetZoomLevel?: number) => void;
  handleResetView: () => void;
  handleZoomStep: (factor: number) => void;
  zoomAtScreenPoint: (
    sx: number,
    sy: number,
    zoomMultiplier: number,
    immediate?: boolean,
  ) => void;
  pinchAndPan: (
    prevCenter: Point2D,
    nextCenter: Point2D,
    zoomRatio: number,
  ) => void;
}

export interface UseConstellationInteractionsResult {
  pointerStateRef: React.MutableRefObject<PointerGestureState>;
  handlePointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  handlePointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  handlePointerUp: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  handleDoubleClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  handleCanvasKeyDown: (e: React.KeyboardEvent<HTMLCanvasElement>) => void;
}

/**
 * Manages pointer drag/pinch gestures, wheel focal zoom, double-tap/click zoom,
 * hover hit-testing, and WAI-ARIA keyboard navigation for the constellation canvas.
 */
export function useConstellationInteractions({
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
}: UseConstellationInteractionsParams): UseConstellationInteractionsResult {
  const pointerStateRef = useRef<PointerGestureState>({
    isDragging: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    movedDistance: 0,
    activePointers: new Map(),
    lastPinchDist: null,
    lastPinchCenter: null,
  });

  const lastTapRef = useRef<{time: number; x: number; y: number}>({
    time: 0,
    x: 0,
    y: 0,
  });

  const findHitAtScreenPos = useCallback(
    (sx: number, sy: number, hitRadiusPx: number): ScatterPoint | null => {
      const cam = cameraRef.current;
      const {width, height} = viewportSize;
      const worldPt = screenToWorld(sx, sy, cam, width, height);
      const scale = getBaseScale(width, height) * cam.zoom;
      const maxWorldRadius = hitRadiusPx / Math.max(1e-6, scale);

      const hit = spatialIndex.queryNearestStar(
        worldPt.x,
        worldPt.y,
        maxWorldRadius,
      );
      return hit ? hit.star : null;
    },
    [cameraRef, viewportSize, screenToWorld, getBaseScale, spatialIndex],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    canvas.setPointerCapture(e.pointerId);

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const ps = pointerStateRef.current;
    ps.activePointers.set(e.pointerId, {x: sx, y: sy});

    cameraRef.current.vx = 0;
    cameraRef.current.vy = 0;

    if (ps.activePointers.size === 1) {
      ps.isDragging = true;
      ps.startX = sx;
      ps.startY = sy;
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

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const ps = pointerStateRef.current;
    if (ps.activePointers.has(e.pointerId)) {
      ps.activePointers.set(e.pointerId, {x: sx, y: sy});
    }

    if (ps.activePointers.size === 2) {
      const pts = Array.from(ps.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const center = {
        x: (pts[0].x + pts[1].x) * 0.5,
        y: (pts[0].y + pts[1].y) * 0.5,
      };

      if (ps.lastPinchCenter && ps.lastPinchDist && ps.lastPinchDist > 10) {
        const ratio = dist / ps.lastPinchDist;
        pinchAndPan(ps.lastPinchCenter, center, ratio);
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

      const scale =
        getBaseScale(viewportSize.width, viewportSize.height) *
        cameraRef.current.zoom;
      const worldDx = -dx / Math.max(1e-6, scale);
      const worldDy = -dy / Math.max(1e-6, scale);

      cameraRef.current.targetX += worldDx;
      cameraRef.current.targetY += worldDy;
      cameraRef.current.x = cameraRef.current.targetX;
      cameraRef.current.y = cameraRef.current.targetY;

      cameraRef.current.vx = cameraRef.current.vx * 0.45 + worldDx * 0.55;
      cameraRef.current.vy = cameraRef.current.vy * 0.45 + worldDy * 0.55;

      triggerRenderRef.current();
      return;
    }

    const hitStar = findHitAtScreenPos(sx, sy, 22);
    if (hitStar) {
      const id = hitStar.id || hitStar.book.id;
      if (hoveredStarId !== id) {
        setHoveredStarId(id);
      }
    } else if (hoveredStarId !== null) {
      setHoveredStarId(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    const rect = canvas?.getBoundingClientRect();
    const sx = rect ? e.clientX - rect.left : 0;
    const sy = rect ? e.clientY - rect.top : 0;

    const ps = pointerStateRef.current;
    ps.activePointers.delete(e.pointerId);

    if (ps.activePointers.size < 2) {
      ps.lastPinchDist = null;
      ps.lastPinchCenter = null;
    }
    if (ps.activePointers.size === 0) {
      ps.isDragging = false;
    }

    if (ps.movedDistance < 7 && rect) {
      cameraRef.current.vx = 0;
      cameraRef.current.vy = 0;

      const now = Date.now();
      const prevTap = lastTapRef.current;
      if (
        e.pointerType === 'touch' &&
        now - prevTap.time < 290 &&
        Math.hypot(sx - prevTap.x, sy - prevTap.y) < 32
      ) {
        lastTapRef.current = {time: 0, x: 0, y: 0};
        const hitStar = findHitAtScreenPos(sx, sy, 34);
        if (hitStar) {
          focusOnStar(
            hitStar,
            Math.max(2.8, cameraRef.current.targetZoom * 1.45),
          );
        } else {
          zoomAtScreenPoint(sx, sy, 1.75);
        }
        return;
      }
      lastTapRef.current = {time: now, x: sx, y: sy};

      const hitRadius = e.pointerType === 'touch' ? 34 : 24;
      const hitStar = findHitAtScreenPos(sx, sy, hitRadius);

      if (hitStar) {
        focusOnStar(hitStar);
      } else if (selectedStarId) {
        setSelectedStarId(null);
      } else if (activeClusterId !== null) {
        setActiveClusterId(null);
      }
    } else {
      triggerRenderRef.current();
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const hitStar = findHitAtScreenPos(sx, sy, 26);
    if (hitStar) {
      focusOnStar(hitStar, Math.max(2.8, cameraRef.current.targetZoom * 1.45));
    } else {
      zoomAtScreenPoint(sx, sy, 1.75);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      const sensitivity = e.ctrlKey ? 0.0085 : 0.0022;
      const clampedDelta = Math.max(-160, Math.min(160, e.deltaY));
      const zoomMultiplier = Math.exp(-clampedDelta * sensitivity);

      zoomAtScreenPoint(sx, sy, zoomMultiplier);
    };

    canvas.addEventListener('wheel', onWheel, {passive: false});
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canvasRef, zoomAtScreenPoint]);

  const handleCanvasKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLCanvasElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomStep(1.35);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomStep(0.75);
        return;
      }
      if (e.key === '0' || e.key === 'Escape') {
        e.preventDefault();
        setSelectedStarId(null);
        setActiveClusterId(null);
        handleResetView();
        return;
      }

      if (plotData.length === 0) {
        return;
      }

      const currentIdx = selectedStarId
        ? plotData.findIndex(
            point => (point.id || point.book.id) === selectedStarId,
          )
        : -1;

      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % plotData.length;
        focusOnStar(plotData[nextIdx]);
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx =
          currentIdx < 0
            ? plotData.length - 1
            : (currentIdx - 1 + plotData.length) % plotData.length;
        focusOnStar(plotData[prevIdx]);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        focusOnStar(plotData[0]);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        focusOnStar(plotData[plotData.length - 1]);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (selectedStar) {
          setIsMobileSheetOpen(true);
        } else {
          focusOnStar(plotData[0]);
        }
      }
    },
    [
      focusOnStar,
      handleResetView,
      handleZoomStep,
      plotData,
      selectedStar,
      selectedStarId,
      setActiveClusterId,
      setIsMobileSheetOpen,
      setSelectedStarId,
    ],
  );

  return {
    pointerStateRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleDoubleClick,
    handleCanvasKeyDown,
  };
}
