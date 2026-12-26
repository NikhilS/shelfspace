import {useCallback, useMemo} from 'react';
import type {ScatterPoint} from '../../hooks/useConstellationData';
import {
  usePanZoomCamera,
  type PanZoomSnapshot,
} from '../../hooks/usePanZoomCamera';
import type {Point2D} from '../../lib/clustering';
import {
  type ClusterGeometry,
  type SemanticLodWeights,
  computeSemanticLod,
} from './types';

export type CameraSnapshot = PanZoomSnapshot;

export interface UseConstellationCameraParams {
  viewportSize: {width: number; height: number};
  plotData: ScatterPoint[];
  clusterById: Map<number, ClusterGeometry>;
  onSelectStar: (id: string | null) => void;
  onSelectCluster: (id: number | null) => void;
  onOpenDrawer?: () => void;
}

const MIN_ZOOM = 0.55;
const MAX_ZOOM = 6.0;
const WORLD_PAN_LIMIT = 145;

function clampConstellationBounds(x: number, y: number): Point2D {
  return {
    x: Math.max(-WORLD_PAN_LIMIT, Math.min(WORLD_PAN_LIMIT, x)),
    y: Math.max(-WORLD_PAN_LIMIT, Math.min(WORLD_PAN_LIMIT, y)),
  };
}

function getConstellationLodTier(zoom: number): number {
  return computeSemanticLod(zoom).tier;
}

export function useConstellationCamera({
  viewportSize,
  plotData,
  clusterById,
  onSelectStar,
  onSelectCluster,
  onOpenDrawer,
}: UseConstellationCameraParams) {
  const {
    cameraRef,
    cameraSnapshot,
    lastCommittedRef,
    triggerRenderRef,
    clampZoom,
    setTarget,
    stepZoom,
    stepPhysics,
    commitSnapshotNow,
  } = usePanZoomCamera({
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    initialX: 0,
    initialY: 0,
    initialZoom: 1,
    clampTarget: clampConstellationBounds,
    getDiscreteKey: getConstellationLodTier,
  });

  const zoomDisplay = Math.round(cameraSnapshot.zoom * 100);
  const lodWeights = useMemo<SemanticLodWeights>(
    () => computeSemanticLod(cameraSnapshot.zoom),
    [cameraSnapshot.zoom],
  );

  const getBaseScale = useCallback((width: number, height: number) => {
    return (Math.min(width, height) * 0.42) / 100;
  }, []);

  const worldToScreen = useCallback(
    (
      wx: number,
      wy: number,
      cam: {x: number; y: number; zoom: number},
      width: number,
      height: number,
    ): Point2D => {
      const scale = getBaseScale(width, height) * cam.zoom;
      return {
        x: width * 0.5 + (wx - cam.x) * scale,
        y: height * 0.5 + (wy - cam.y) * scale,
      };
    },
    [getBaseScale],
  );

  const screenToWorld = useCallback(
    (
      sx: number,
      sy: number,
      cam: {x: number; y: number; zoom: number},
      width: number,
      height: number,
    ): Point2D => {
      const scale = getBaseScale(width, height) * cam.zoom;
      return {
        x: cam.x + (sx - width * 0.5) / Math.max(1e-6, scale),
        y: cam.y + (sy - height * 0.5) / Math.max(1e-6, scale),
      };
    },
    [getBaseScale],
  );

  const focusOnStar = useCallback(
    (star: ScatterPoint, targetZoomLevel?: number) => {
      const id = star.id || star.book.id;
      onSelectStar(id);
      onSelectCluster(star.clusterId >= 0 ? star.clusterId : null);
      if (onOpenDrawer) {
        onOpenDrawer();
      }
      const nextZoom = Math.max(
        cameraRef.current.targetZoom,
        targetZoomLevel ?? 1.85,
      );
      setTarget(star.x, star.y, nextZoom);
    },
    [cameraRef, onSelectStar, onSelectCluster, onOpenDrawer, setTarget],
  );

  const focusOnCluster = useCallback(
    (clusterId: number) => {
      const cluster = clusterById.get(clusterId);
      if (!cluster) {
        return;
      }
      onSelectStar(null);
      onSelectCluster(clusterId);
      if (onOpenDrawer) {
        onOpenDrawer();
      }

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const idx of cluster.pointIndices) {
        const pt = plotData[idx];
        if (!pt) {
          continue;
        }
        if (pt.x < minX) {
          minX = pt.x;
        }
        if (pt.x > maxX) {
          maxX = pt.x;
        }
        if (pt.y < minY) {
          minY = pt.y;
        }
        if (pt.y > maxY) {
          maxY = pt.y;
        }
      }

      const span = Math.max(26, maxX - minX, maxY - minY);
      const fitZoom = Math.max(1.35, Math.min(3.1, 130 / span));

      setTarget((minX + maxX) * 0.5, (minY + maxY) * 0.5, fitZoom);
    },
    [
      clusterById,
      plotData,
      onSelectStar,
      onSelectCluster,
      onOpenDrawer,
      setTarget,
    ],
  );

  const handleResetView = useCallback(() => {
    onSelectStar(null);
    onSelectCluster(null);
    setTarget(0, 0, 1);
  }, [onSelectStar, onSelectCluster, setTarget]);

  const handleZoomStep = useCallback(
    (factor: number) => {
      stepZoom(factor);
    },
    [stepZoom],
  );

  /**
   * Zooms proportionally toward a specific screen point `(sx, sy)`,
   * keeping the world point beneath the cursor anchored in place.
   */
  const zoomAtScreenPoint = useCallback(
    (sx: number, sy: number, zoomMultiplier: number, immediate = false) => {
      const cam = cameraRef.current;
      const worldBefore = screenToWorld(
        sx,
        sy,
        cam,
        viewportSize.width,
        viewportSize.height,
      );

      const nextZoom = clampZoom(cam.targetZoom * zoomMultiplier);
      const nextScale =
        getBaseScale(viewportSize.width, viewportSize.height) * nextZoom;

      const targetX =
        worldBefore.x -
        (sx - viewportSize.width * 0.5) / Math.max(1e-6, nextScale);
      const targetY =
        worldBefore.y -
        (sy - viewportSize.height * 0.5) / Math.max(1e-6, nextScale);

      setTarget(targetX, targetY, nextZoom, immediate);
    },
    [
      cameraRef,
      clampZoom,
      viewportSize,
      screenToWorld,
      getBaseScale,
      setTarget,
    ],
  );

  /**
   * Atomically solves simultaneous two-finger midpoint pan and focal-point pinch zoom
   * so the world point under `prevCenter` moves directly under `nextCenter` at the new scale.
   */
  const pinchAndPan = useCallback(
    (prevCenter: Point2D, nextCenter: Point2D, zoomRatio: number) => {
      const cam = cameraRef.current;
      const worldAnchor = screenToWorld(
        prevCenter.x,
        prevCenter.y,
        cam,
        viewportSize.width,
        viewportSize.height,
      );

      const nextZoom = clampZoom(cam.zoom * zoomRatio);
      const nextScale =
        getBaseScale(viewportSize.width, viewportSize.height) * nextZoom;

      const bounded = clampConstellationBounds(
        worldAnchor.x -
          (nextCenter.x - viewportSize.width * 0.5) / Math.max(1e-6, nextScale),
        worldAnchor.y -
          (nextCenter.y - viewportSize.height * 0.5) /
            Math.max(1e-6, nextScale),
      );

      cam.vx = 0;
      cam.vy = 0;
      cam.zoom = nextZoom;
      cam.targetZoom = nextZoom;
      cam.x = bounded.x;
      cam.targetX = bounded.x;
      cam.y = bounded.y;
      cam.targetY = bounded.y;

      triggerRenderRef.current();
    },
    [
      cameraRef,
      clampZoom,
      viewportSize,
      screenToWorld,
      getBaseScale,
      triggerRenderRef,
    ],
  );

  const stepCameraPhysics = useCallback(
    (isDragging: boolean): boolean => stepPhysics(isDragging),
    [stepPhysics],
  );

  return {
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
    commitSnapshotNow,
  };
}
