import type {ScatterPoint} from '../../hooks/useConstellationData';
import type {Point2D, SemanticWebEdge} from '../../lib/clustering';
import {
  type ClusterGeometry,
  type ConstellationColorLens,
  hexToRgba,
} from './types';

export const OFFSCREEN_WORLD_HALF_X = 185;
export const OFFSCREEN_WORLD_HALF_Y = 118;
export const OFFSCREEN_WORLD_SPAN = OFFSCREEN_WORLD_HALF_X;

const OFFSCREEN_WIDTH_PX = 2220;
const OFFSCREEN_HEIGHT_PX = 1416;

interface StaticWorldLayerCache {
  canvas: HTMLCanvasElement;
  plotDataRef: ScatterPoint[];
  clustersRef: ClusterGeometry[];
  isDark: boolean;
  focusedClusterId: number | null;
  colorLens: ConstellationColorLens;
}

let staticWorldCache: StaticWorldLayerCache | null = null;

/**
 * Draws a smooth closed Catmull-Rom spline through polygon vertices on a 2D canvas.
 */
export function traceSmoothClosedHull(
  ctx: CanvasRenderingContext2D,
  pts: Point2D[],
  tension = 0.28,
): void {
  const n = pts.length;
  if (n < 3) {
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);

  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];

    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;

    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }

  ctx.closePath();
}

function worldToOffscreen(wx: number, wy: number): Point2D {
  const halfW = OFFSCREEN_WIDTH_PX * 0.5;
  const halfH = OFFSCREEN_HEIGHT_PX * 0.5;
  return {
    x: halfW + (wx / OFFSCREEN_WORLD_HALF_X) * halfW,
    y: halfH + (wy / OFFSCREEN_WORLD_HALF_Y) * halfH,
  };
}

/**
 * Pre-renders the Open Starfield Continuum static layer into a 16:10 offscreen canvas:
 * - Zero resting nebula blobs or territory washes (unobstructed archival star plate).
 * - When a theme is focused, renders a whisper-quiet organic contour wash + dashed hairline.
 * - Renders crisp, pruned intra-cluster constellation asterisms in restrained archival ink.
 */
export function getOrBuildStaticWorldLayer(
  plotData: ScatterPoint[],
  clustersGeometry: ClusterGeometry[],
  _semanticWebEdges: SemanticWebEdge[],
  isDark: boolean,
  focusedClusterId: number | null,
  colorLens: ConstellationColorLens = 'themes',
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') {
    return null;
  }

  if (
    staticWorldCache &&
    staticWorldCache.plotDataRef === plotData &&
    staticWorldCache.clustersRef === clustersGeometry &&
    staticWorldCache.isDark === isDark &&
    staticWorldCache.focusedClusterId === focusedClusterId &&
    staticWorldCache.colorLens === colorLens
  ) {
    return staticWorldCache.canvas;
  }

  const offCanvas =
    staticWorldCache?.canvas ?? document.createElement('canvas');
  offCanvas.width = OFFSCREEN_WIDTH_PX;
  offCanvas.height = OFFSCREEN_HEIGHT_PX;

  let offCtx: CanvasRenderingContext2D | null;
  try {
    offCtx = offCanvas.getContext('2d');
  } catch {
    return null;
  }
  if (!offCtx) {
    return null;
  }

  offCtx.clearRect(0, 0, OFFSCREEN_WIDTH_PX, OFFSCREEN_HEIGHT_PX);

  // 1. Focus-Only Subtle Organic Contour (Open Starfield Continuum: zero resting blobs!)
  if (focusedClusterId !== null) {
    const focusedCluster = clustersGeometry.find(
      c => c.clusterId === focusedClusterId,
    );
    if (focusedCluster && focusedCluster.hullPoints.length >= 3) {
      const hullOff = focusedCluster.hullPoints.map(p =>
        worldToOffscreen(p.x, p.y),
      );
      const contourColor =
        colorLens === 'themes'
          ? focusedCluster.color
          : isDark
            ? '#FF5A36'
            : '#D13B1F';

      offCtx.save();
      traceSmoothClosedHull(offCtx, hullOff, 0.28);
      offCtx.fillStyle = hexToRgba(contourColor, isDark ? 0.1 : 0.07);
      offCtx.fill();

      offCtx.setLineDash([12, 10]);
      offCtx.strokeStyle = hexToRgba(contourColor, isDark ? 0.44 : 0.34);
      offCtx.lineWidth = 1.6;
      offCtx.stroke();
      offCtx.restore();
    }
  }

  // 2. Pruned Intra-Cluster Constellation Asterisms (clean engraving hairlines)
  const offPts = plotData.map(p => worldToOffscreen(p.x, p.y));
  const neutralInk = isDark ? '#9C948A' : '#78716C';

  for (const cluster of clustersGeometry) {
    if (cluster.mstEdges.length === 0) {
      continue;
    }

    const isFocused = focusedClusterId === cluster.clusterId;
    const isDimmed = focusedClusterId !== null && !isFocused;

    const lineColor = colorLens === 'themes' ? cluster.color : neutralInk;
    const lineAlpha = isFocused
      ? isDark
        ? 0.62
        : 0.54
      : isDimmed
        ? 0.06
        : colorLens === 'themes'
          ? isDark
            ? 0.3
            : 0.25
          : isDark
            ? 0.18
            : 0.16;

    offCtx.save();
    offCtx.strokeStyle = hexToRgba(lineColor, lineAlpha);
    offCtx.lineWidth = isFocused ? 2.4 : 1.5;
    offCtx.lineCap = 'round';

    offCtx.beginPath();
    for (const [uIdx, vIdx] of cluster.mstEdges) {
      const pu = offPts[uIdx];
      const pv = offPts[vIdx];
      if (!pu || !pv) {
        continue;
      }
      offCtx.moveTo(pu.x, pu.y);
      offCtx.lineTo(pv.x, pv.y);
    }
    offCtx.stroke();
    offCtx.restore();
  }

  staticWorldCache = {
    canvas: offCanvas,
    plotDataRef: plotData,
    clustersRef: clustersGeometry,
    isDark,
    focusedClusterId,
    colorLens,
  };

  return offCanvas;
}

export function renderDirectNebulaAndWebFallback(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  isDark: boolean;
  cam: {x: number; y: number; zoom: number};
  worldScale: number;
  focusedClusterId: number | null;
  colorLens?: ConstellationColorLens;
  clustersGeometry: ClusterGeometry[];
  semanticWebEdges: SemanticWebEdge[];
  screenPts: Point2D[];
  worldToScreen: (
    wx: number,
    wy: number,
    cam: {x: number; y: number; zoom: number},
    width: number,
    height: number,
  ) => Point2D;
}): void {
  const {
    ctx,
    width,
    height,
    isDark,
    cam,
    focusedClusterId,
    colorLens = 'themes',
    clustersGeometry,
    screenPts,
    worldToScreen,
  } = params;

  if (focusedClusterId !== null) {
    const focusedCluster = clustersGeometry.find(
      c => c.clusterId === focusedClusterId,
    );
    if (focusedCluster && focusedCluster.hullPoints.length >= 3) {
      const hullScreen = focusedCluster.hullPoints.map(p =>
        worldToScreen(p.x, p.y, cam, width, height),
      );
      const contourColor =
        colorLens === 'themes'
          ? focusedCluster.color
          : isDark
            ? '#FF5A36'
            : '#D13B1F';

      ctx.save();
      traceSmoothClosedHull(ctx, hullScreen, 0.28);
      ctx.fillStyle = hexToRgba(contourColor, isDark ? 0.1 : 0.07);
      ctx.fill();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = hexToRgba(contourColor, isDark ? 0.44 : 0.34);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
  }

  const neutralInk = isDark ? '#9C948A' : '#78716C';
  for (const cluster of clustersGeometry) {
    if (cluster.mstEdges.length === 0) {
      continue;
    }
    const isFocused = focusedClusterId === cluster.clusterId;
    const isDimmed = focusedClusterId !== null && !isFocused;
    const lineColor = colorLens === 'themes' ? cluster.color : neutralInk;
    const lineAlpha = isFocused
      ? isDark
        ? 0.6
        : 0.52
      : isDimmed
        ? 0.06
        : isDark
          ? 0.28
          : 0.24;

    ctx.save();
    ctx.strokeStyle = hexToRgba(lineColor, lineAlpha);
    ctx.lineWidth = isFocused ? 1.35 : 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const [uIdx, vIdx] of cluster.mstEdges) {
      const pu = screenPts[uIdx];
      const pv = screenPts[vIdx];
      if (!pu || !pv) {
        continue;
      }
      ctx.moveTo(pu.x, pu.y);
      ctx.lineTo(pv.x, pv.y);
    }
    ctx.stroke();
    ctx.restore();
  }
}
