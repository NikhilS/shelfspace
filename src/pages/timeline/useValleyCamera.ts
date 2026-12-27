import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  computeValleyLod,
  sampleSplineAtProgress,
} from './valleyGeometryBuilder';
import {
  type ValleyCameraSnapshot,
  type ValleyCameraState,
  type ValleyGeometry,
  type ValleyLodWeights,
} from './valleyTypes';

const MIN_ZOOM = 0.22;
const MAX_ZOOM = 3.2;
const MIN_S = 0.02;
const MAX_S = 0.98;
const MAX_PAN_X = 9.5;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface Camera3DPose {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
  pitchRad: number;
  yawRad: number;
  distance: number;
}

export interface ValleyOrthoView {
  centerX: number;
  centerZ: number;
  halfW: number;
  halfH: number;
  camY: number;
  pxPerWorld: number;
}

/**
 * Computes a flat, zero-parallax orthographic planimetric view looking straight down
 * onto the `(X, Z)` drafting sheet (`-Z` North/Top -> `+Z` South/Bottom).
 * Automatically preserves generous breathing room for both the minimalist era
 * illustration bank and upright book shelf gallery across desktop and 390px mobile.
 */
export function computeValleyOrthoView(
  cam: {s: number; panX: number; zoom: number},
  geometry: ValleyGeometry,
  width: number,
  height: number,
): ValleyOrthoView {
  const anchor = sampleSplineAtProgress(geometry.samples, cam.s);
  const safeZoom = clamp(cam.zoom, MIN_ZOOM, MAX_ZOOM);
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const aspect = clamp(safeW / safeH, 0.42, 2.8);

  // Subtle horizontal centering keeps the meandering river calm and balanced
  const meanderFollow = safeZoom < 1.0 ? 0.16 * safeZoom : 0.2;
  const centerX = anchor.x * meanderFollow + cam.panX;
  const centerZ = anchor.z;

  // Guarantee both illustration bank + river + upright 3-wide book shelf fit comfortably
  const baseHalfH = 10.8 / safeZoom;
  const minHalfW = 10.9 / safeZoom;
  const halfW = Math.max(baseHalfH * aspect, minHalfW);
  const halfH = halfW / aspect;

  return {
    centerX,
    centerZ,
    halfW,
    halfH,
    camY: 60,
    pxPerWorld: safeW / Math.max(1e-4, halfW * 2),
  };
}

/**
 * Computes subtle inverse-zoom visual scale compensation for book covers and
 * architectural illustrations as the user zooms out below 1.0, keeping covers
 * and era vignettes inviting and legible in panoramic views while preserving
 * exact proportions at default (1.0) and close-inspection zoom levels.
 */
export function computeZoomOutVisualScales(zoom: number): {
  bookScale: number;
  artScale: number;
} {
  const safeZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  if (safeZoom >= 1) {
    return {bookScale: 1, artScale: 1};
  }
  const invZoom = 1 / safeZoom;
  return {
    bookScale: clamp(Math.pow(invZoom, 0.28), 1, 1.48),
    artScale: clamp(Math.pow(invZoom, 0.34), 1, 1.65),
  };
}

/**
 * Computes the vertical (North -Z to South +Z) 2.5D architectural diorama camera pose.
 * Automatically adapts framing distance on portrait mobile screens so both the riverbank
 * illustration and curated hardcover exhibition crescent breathe comfortably inside the frame.
 */
export function computeValleyCameraPose(
  cam: {s: number; panX: number; zoom: number},
  geometry: ValleyGeometry,
  aspect = 1.5,
): Camera3DPose {
  const anchor = sampleSplineAtProgress(geometry.samples, cam.s);
  const safeZoom = clamp(cam.zoom, MIN_ZOOM, MAX_ZOOM);

  const meanderFollow = safeZoom < 1.0 ? 0.34 * safeZoom : 0.34;
  const lookX = anchor.x * meanderFollow + cam.panX;
  const lookY = 0.42;
  const lookZ = anchor.z;

  // Adaptive cinematic pitch:
  // 0.22 Grand Panorama -> 63 deg soaring bird's-eye atlas view
  // 1.00 Valley Vista   -> 43 deg 2.5D diorama
  // 2.60 Close Inspect  -> 29 deg intimate riverbank angle
  let pitchDeg: number;
  if (safeZoom < 1.0) {
    const outT = clamp((1.0 - safeZoom) / (1.0 - MIN_ZOOM), 0, 1);
    pitchDeg = 43 + outT * 20;
  } else {
    const inT = clamp((safeZoom - 1.0) / 1.65, 0, 1);
    pitchDeg = 43 - inT * 14;
  }
  const pitchRad = (pitchDeg * Math.PI) / 180;

  const yawWeight = safeZoom < 0.8 ? safeZoom * 0.08 : 0.1;
  const yawRad = clamp(-anchor.tx * yawWeight, -0.13, 0.13);

  // Pull back smoothly on tall portrait mobile screens so both bank artwork & 5-book gallery fan stay 100% framed
  const safeAspect = clamp(aspect, 0.42, 2.5);
  const portraitCompensation =
    safeAspect < 0.95 ? clamp(Math.pow(0.95 / safeAspect, 0.82), 1, 1.76) : 1;

  const distance = (23.2 * portraitCompensation) / Math.max(0.22, safeZoom);
  const horizDist = Math.cos(pitchRad) * distance;
  const camY = lookY + Math.sin(pitchRad) * distance;
  const camX = lookX + Math.sin(yawRad) * horizDist;
  const camZ = lookZ + Math.cos(yawRad) * horizDist;

  return {
    camX,
    camY,
    camZ,
    lookX,
    lookY,
    lookZ,
    pitchRad,
    yawRad,
    distance,
  };
}

function resolveInitialCamera(geometry: ValleyGeometry): {
  s: number;
  zoom: number;
} {
  if (geometry.eraNodes.length === 0) {
    return {s: 0.5, zoom: 1.0};
  }
  const firstNode = geometry.eraNodes[0];
  const zoom = geometry.eraNodes.length <= 2 ? 1.06 : 0.98;
  return {
    s: clamp(firstNode.s, MIN_S, MAX_S),
    zoom,
  };
}

export function findNearestEraKey(
  geometry: ValleyGeometry,
  s: number,
): number | null {
  if (geometry.eraNodes.length === 0) {
    return null;
  }
  let bestKey = geometry.eraNodes[0].cluster.key;
  let bestDiff = Math.abs(geometry.eraNodes[0].s - s);
  for (let i = 1; i < geometry.eraNodes.length; i++) {
    const diff = Math.abs(geometry.eraNodes[i].s - s);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestKey = geometry.eraNodes[i].cluster.key;
    }
  }
  return bestKey;
}

export interface UseValleyCameraParams {
  geometry: ValleyGeometry;
  viewportSize: {width: number; height: number};
  onSelectCluster?: (clusterKey: number | null) => void;
}

export function useValleyCamera({
  geometry,
  viewportSize,
  onSelectCluster,
}: UseValleyCameraParams) {
  const initial = useMemo(() => resolveInitialCamera(geometry), [geometry]);

  const cameraRef = useRef<ValleyCameraState>({
    s: initial.s,
    targetS: initial.s,
    panX: 0,
    targetPanX: 0,
    zoom: initial.zoom,
    targetZoom: initial.zoom,
  });

  const [cameraSnapshot, setCameraSnapshot] = useState<ValleyCameraSnapshot>(
    () => {
      const sample = sampleSplineAtProgress(geometry.samples, initial.s);
      return {
        s: initial.s,
        panX: 0,
        zoom: initial.zoom,
        focalYear:
          geometry.samples.length > 0 ? Math.round(sample.yearEstimate) : null,
        focalEraKey: findNearestEraKey(geometry, initial.s),
      };
    },
  );

  const prevArcRef = useRef<number>(geometry.totalArcLength);
  const prevEraCountRef = useRef<number>(geometry.eraNodes.length);
  useEffect(() => {
    if (
      prevArcRef.current !== geometry.totalArcLength ||
      prevEraCountRef.current !== geometry.eraNodes.length
    ) {
      prevArcRef.current = geometry.totalArcLength;
      prevEraCountRef.current = geometry.eraNodes.length;
      const next = resolveInitialCamera(geometry);
      const cam = cameraRef.current;
      cam.s = next.s;
      cam.targetS = next.s;
      cam.panX = 0;
      cam.targetPanX = 0;
      cam.zoom = next.zoom;
      cam.targetZoom = next.zoom;

      const sample = sampleSplineAtProgress(geometry.samples, next.s);
      setCameraSnapshot({
        s: next.s,
        panX: 0,
        zoom: next.zoom,
        focalYear:
          geometry.samples.length > 0 ? Math.round(sample.yearEstimate) : null,
        focalEraKey: findNearestEraKey(geometry, next.s),
      });
    }
  }, [geometry]);

  const lodWeights = useMemo<ValleyLodWeights>(
    () => computeValleyLod(cameraSnapshot.zoom),
    [cameraSnapshot.zoom],
  );

  const glideToProgress = useCallback((nextS: number, immediate = false) => {
    const clamped = clamp(nextS, MIN_S, MAX_S);
    const cam = cameraRef.current;
    cam.targetS = clamped;
    if (immediate) {
      cam.s = clamped;
    }
  }, []);

  const focusOnEra = useCallback(
    (clusterKey: number, targetZoom?: number) => {
      const node = geometry.eraNodes.find(n => n.cluster.key === clusterKey);
      if (!node) {
        return;
      }
      const cam = cameraRef.current;
      cam.targetS = clamp(node.s, MIN_S, MAX_S);
      cam.targetPanX = 0;
      if (targetZoom !== undefined) {
        cam.targetZoom = clamp(targetZoom, MIN_ZOOM, MAX_ZOOM);
      }
    },
    [geometry.eraNodes],
  );

  const resolveStepEraTarget = useCallback(
    (direction: -1 | 1, activeClusterKey: number | null) => {
      if (geometry.eraNodes.length === 0) {
        return null;
      }
      let currentIdx = -1;
      if (activeClusterKey !== null) {
        currentIdx = geometry.eraNodes.findIndex(
          n => n.cluster.key === activeClusterKey,
        );
      }
      if (currentIdx === -1) {
        const curS = cameraRef.current.targetS;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < geometry.eraNodes.length; i++) {
          const d = Math.abs(geometry.eraNodes[i].s - curS);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        currentIdx = bestIdx;
      }
      const nextIdx = clamp(
        currentIdx + direction,
        0,
        geometry.eraNodes.length - 1,
      );
      return geometry.eraNodes[nextIdx] ?? null;
    },
    [geometry.eraNodes],
  );

  const panByLateralDelta = useCallback(
    (dxPx: number) => {
      const cam = cameraRef.current;
      const safeW = Math.max(300, viewportSize.width);
      const worldPerPx = 24 / (safeW * Math.max(0.35, cam.zoom));
      const dx = -dxPx * worldPerPx;
      cam.targetPanX = clamp(cam.targetPanX + dx, -MAX_PAN_X, MAX_PAN_X);
      cam.panX = cam.targetPanX;
    },
    [viewportSize.width],
  );

  const zoomByFactor = useCallback((factor: number, immediate = false) => {
    const cam = cameraRef.current;
    const nextZoom = clamp(cam.targetZoom * factor, MIN_ZOOM, MAX_ZOOM);
    cam.targetZoom = nextZoom;
    if (immediate) {
      cam.zoom = nextZoom;
    }
  }, []);

  const resetVista = useCallback(() => {
    const next = resolveInitialCamera(geometry);
    const cam = cameraRef.current;
    cam.targetS = next.s;
    cam.targetPanX = 0;
    cam.targetZoom = next.zoom;
    if (onSelectCluster) {
      onSelectCluster(null);
    }
  }, [geometry, onSelectCluster]);

  const lastSnapshotCommitRef = useRef<number>(0);

  /**
   * Advances damped spring camera physics by one frame.
   * Returns `true` if the camera changed meaningfully this frame.
   */
  const stepCameraPhysics = useCallback(
    (isDragging: boolean): boolean => {
      const cam = cameraRef.current;
      let moved = false;

      if (!isDragging && Math.abs(cam.targetPanX) > 0.01) {
        if (cam.zoom < 1.35) {
          cam.targetPanX *= 0.96;
          if (Math.abs(cam.targetPanX) < 0.01) {
            cam.targetPanX = 0;
          }
          moved = true;
        }
      }

      const ds = cam.targetS - cam.s;
      const dx = cam.targetPanX - cam.panX;
      const dZoom = cam.targetZoom - cam.zoom;

      if (Math.abs(ds) > 0.00012) {
        cam.s += ds * 0.18;
        moved = true;
      } else if (cam.s !== cam.targetS) {
        cam.s = cam.targetS;
        moved = true;
      }

      if (Math.abs(dx) > 0.002) {
        cam.panX += dx * 0.16;
        moved = true;
      } else if (cam.panX !== cam.targetPanX) {
        cam.panX = cam.targetPanX;
        moved = true;
      }

      if (Math.abs(dZoom) > 0.0015) {
        cam.zoom += dZoom * 0.16;
        moved = true;
      } else if (cam.zoom !== cam.targetZoom) {
        cam.zoom = cam.targetZoom;
        moved = true;
      }

      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (moved && now - lastSnapshotCommitRef.current > 32) {
        lastSnapshotCommitRef.current = now;
        const sample = sampleSplineAtProgress(geometry.samples, cam.s);
        setCameraSnapshot({
          s: cam.s,
          panX: cam.panX,
          zoom: cam.zoom,
          focalYear:
            geometry.samples.length > 0
              ? Math.round(sample.yearEstimate)
              : null,
          focalEraKey: findNearestEraKey(geometry, cam.s),
        });
      }

      return moved;
    },
    [geometry],
  );

  return {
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
  };
}
