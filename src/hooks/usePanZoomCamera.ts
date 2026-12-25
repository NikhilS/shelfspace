import {useCallback, useRef, useState} from 'react';
import {prefersReducedMotion} from '../lib/motion';

export interface PanZoomCameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  vx: number;
  vy: number;
}

export interface PanZoomSnapshot {
  x: number;
  y: number;
  zoom: number;
}

export interface PanZoomPoint {
  x: number;
  y: number;
}

export interface UsePanZoomCameraOptions {
  minZoom: number;
  maxZoom: number;
  initialX?: number;
  initialY?: number;
  initialZoom?: number;
  damping?: number;
  inertiaFriction?: number;
  /**
   * Optional clamp function applied to `(x, y)` given the current `zoom`.
   */
  clampTarget?: (x: number, y: number, zoom: number) => PanZoomPoint;
  /**
   * Optional discrete tier key (for example semantic LOD tier or map cluster zoom bucket).
   * Whenever this key changes during active motion, a React snapshot commit is emitted
   * immediately so React overlays/clusters update right on cue without committing 60fps.
   */
  getDiscreteKey?: (zoom: number) => string | number;
  /**
   * Optional imperative callback invoked whenever a camera mutation requests a new frame.
   */
  onRequestFrame?: () => void;
}

const DEFAULT_DAMPING = 0.2;
const DEFAULT_INERTIA_FRICTION = 0.88;
const VELOCITY_EPSILON = 0.008;
const POS_EPSILON = 0.012;
const ZOOM_EPSILON = 0.0012;

/**
 * Shared ref-driven 2D pan/zoom camera physics hook for canvas and SVG atlases.
 *
 * Key performance invariant:
 * - During active drag, pinch, wheel zoom, or smooth fly-to glides, all mutable
 *   camera state stays inside `cameraRef` with **0 React commits per frame**.
 * - React `cameraSnapshot` commits ONLY when:
 *   1) Motion settles cleanly (`!isDragging && !isInterpolating`), OR
 *   2) `getDiscreteKey(zoom)` crosses a discrete boundary (e.g. LOD or cluster tier), OR
 *   3) `commitSnapshotNow()` is called explicitly.
 */
export function usePanZoomCamera({
  minZoom,
  maxZoom,
  initialX = 0,
  initialY = 0,
  initialZoom = 1,
  damping = DEFAULT_DAMPING,
  inertiaFriction = DEFAULT_INERTIA_FRICTION,
  clampTarget,
  getDiscreteKey,
  onRequestFrame,
}: UsePanZoomCameraOptions) {
  const cameraRef = useRef<PanZoomCameraState>({
    x: initialX,
    y: initialY,
    zoom: initialZoom,
    targetX: initialX,
    targetY: initialY,
    targetZoom: initialZoom,
    vx: 0,
    vy: 0,
  });

  const [cameraSnapshot, setCameraSnapshot] = useState<PanZoomSnapshot>({
    x: initialX,
    y: initialY,
    zoom: initialZoom,
  });

  const lastCommittedRef = useRef<PanZoomSnapshot>({
    x: initialX,
    y: initialY,
    zoom: initialZoom,
  });

  const lastDiscreteKeyRef = useRef<string | number | undefined>(
    getDiscreteKey ? getDiscreteKey(initialZoom) : undefined,
  );

  const clampTargetRef = useRef(clampTarget);
  clampTargetRef.current = clampTarget;

  const getDiscreteKeyRef = useRef(getDiscreteKey);
  getDiscreteKeyRef.current = getDiscreteKey;

  const triggerRenderRef = useRef<() => void>(() => {
    onRequestFrame?.();
  });

  const clampZoom = useCallback(
    (z: number) => Math.max(minZoom, Math.min(maxZoom, z)),
    [minZoom, maxZoom],
  );

  const applyBounds = useCallback((x: number, y: number, zoom: number) => {
    if (clampTargetRef.current) {
      return clampTargetRef.current(x, y, zoom);
    }
    return {x, y};
  }, []);

  const commitSnapshotNow = useCallback((force = false) => {
    const cam = cameraRef.current;
    const prev = lastCommittedRef.current;
    const nextDiscreteKey = getDiscreteKeyRef.current
      ? getDiscreteKeyRef.current(cam.zoom)
      : undefined;
    const discreteChanged = nextDiscreteKey !== lastDiscreteKeyRef.current;

    if (
      !force &&
      !discreteChanged &&
      Math.abs(prev.x - cam.x) < 0.02 &&
      Math.abs(prev.y - cam.y) < 0.02 &&
      Math.abs(prev.zoom - cam.zoom) < 0.002
    ) {
      return false;
    }

    const nextSnapshot: PanZoomSnapshot = {
      x: cam.x,
      y: cam.y,
      zoom: cam.zoom,
    };
    lastCommittedRef.current = nextSnapshot;
    lastDiscreteKeyRef.current = nextDiscreteKey;
    setCameraSnapshot(nextSnapshot);
    return true;
  }, []);

  const setTarget = useCallback(
    (
      targetX: number,
      targetY: number,
      targetZoom: number,
      immediate = false,
    ) => {
      const cam = cameraRef.current;
      const nextZoom = clampZoom(targetZoom);
      const bounded = applyBounds(targetX, targetY, nextZoom);
      cam.vx = 0;
      cam.vy = 0;
      cam.targetX = bounded.x;
      cam.targetY = bounded.y;
      cam.targetZoom = nextZoom;

      if (immediate || prefersReducedMotion()) {
        cam.x = bounded.x;
        cam.y = bounded.y;
        cam.zoom = nextZoom;
        commitSnapshotNow();
      }
      triggerRenderRef.current();
    },
    [applyBounds, clampZoom, commitSnapshotNow],
  );

  const panByWorldDelta = useCallback(
    (worldDx: number, worldDy: number, trackVelocity = true) => {
      const cam = cameraRef.current;
      const bounded = applyBounds(
        cam.targetX + worldDx,
        cam.targetY + worldDy,
        cam.zoom,
      );
      cam.targetX = bounded.x;
      cam.targetY = bounded.y;
      cam.x = bounded.x;
      cam.y = bounded.y;
      if (trackVelocity) {
        cam.vx = cam.vx * 0.45 + worldDx * 0.55;
        cam.vy = cam.vy * 0.45 + worldDy * 0.55;
      } else {
        cam.vx = 0;
        cam.vy = 0;
      }
      triggerRenderRef.current();
    },
    [applyBounds],
  );

  const stepZoom = useCallback(
    (factor: number, immediate = false) => {
      const cam = cameraRef.current;
      const nextZoom = clampZoom(cam.targetZoom * factor);
      const bounded = applyBounds(cam.targetX, cam.targetY, nextZoom);
      cam.vx = 0;
      cam.vy = 0;
      cam.targetZoom = nextZoom;
      cam.targetX = bounded.x;
      cam.targetY = bounded.y;

      if (immediate || prefersReducedMotion()) {
        cam.zoom = nextZoom;
        cam.x = bounded.x;
        cam.y = bounded.y;
        commitSnapshotNow();
      }
      triggerRenderRef.current();
    },
    [applyBounds, clampZoom, commitSnapshotNow],
  );

  const stopVelocity = useCallback(() => {
    cameraRef.current.vx = 0;
    cameraRef.current.vy = 0;
  }, []);

  /**
   * Advances inertial velocity & damped target interpolation by one frame.
   * Returns `true` while another rAF frame is needed.
   * Never calls React `setState` while actively moving unless a discrete tier boundary is crossed.
   */
  const stepPhysics = useCallback(
    (isDragging: boolean): boolean => {
      const cam = cameraRef.current;
      const reducedMotion = prefersReducedMotion();

      if (reducedMotion) {
        cam.vx = 0;
        cam.vy = 0;
      } else if (
        !isDragging &&
        (Math.abs(cam.vx) > VELOCITY_EPSILON ||
          Math.abs(cam.vy) > VELOCITY_EPSILON)
      ) {
        cam.targetX += cam.vx;
        cam.targetY += cam.vy;
        cam.x = cam.targetX;
        cam.y = cam.targetY;
        cam.vx *= inertiaFriction;
        cam.vy *= inertiaFriction;
        if (Math.abs(cam.vx) <= VELOCITY_EPSILON) {
          cam.vx = 0;
        }
        if (Math.abs(cam.vy) <= VELOCITY_EPSILON) {
          cam.vy = 0;
        }
      }

      const boundedTarget = applyBounds(
        cam.targetX,
        cam.targetY,
        cam.targetZoom,
      );
      cam.targetX = boundedTarget.x;
      cam.targetY = boundedTarget.y;

      const dx = cam.targetX - cam.x;
      const dy = cam.targetY - cam.y;
      const dz = cam.targetZoom - cam.zoom;

      const isInterpolating =
        !reducedMotion &&
        (Math.abs(dx) > POS_EPSILON ||
          Math.abs(dy) > POS_EPSILON ||
          Math.abs(dz) > ZOOM_EPSILON ||
          Math.abs(cam.vx) > VELOCITY_EPSILON ||
          Math.abs(cam.vy) > VELOCITY_EPSILON);

      if (isInterpolating) {
        cam.x += dx * damping;
        cam.y += dy * damping;
        cam.zoom += dz * damping;
      } else {
        cam.x = cam.targetX;
        cam.y = cam.targetY;
        cam.zoom = cam.targetZoom;
      }

      const boundedCurrent = applyBounds(cam.x, cam.y, cam.zoom);
      cam.x = boundedCurrent.x;
      cam.y = boundedCurrent.y;

      if (getDiscreteKeyRef.current) {
        const nextDiscreteKey = getDiscreteKeyRef.current(cam.zoom);
        if (nextDiscreteKey !== lastDiscreteKeyRef.current) {
          commitSnapshotNow(true);
        }
      }

      if (!isDragging && !isInterpolating) {
        commitSnapshotNow(false);
      }

      return isInterpolating;
    },
    [applyBounds, commitSnapshotNow, damping, inertiaFriction],
  );

  return {
    cameraRef,
    cameraSnapshot,
    lastCommittedRef,
    triggerRenderRef,
    clampZoom,
    applyBounds,
    setTarget,
    panByWorldDelta,
    stepZoom,
    stopVelocity,
    stepPhysics,
    commitSnapshotNow,
  };
}
