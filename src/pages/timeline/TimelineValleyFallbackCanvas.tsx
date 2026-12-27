import {useEffect, useRef} from 'react';
import {computeValleyOrthoView} from './useValleyCamera';
import {resolveValleyThemePalette} from './valleyShaders';
import {type ProjectedEraMarker, type ValleyGeometry} from './valleyTypes';

export interface TimelineValleyFallbackCanvasProps {
  geometry: ValleyGeometry;
  cam: {s: number; panX: number; zoom: number};
  width: number;
  height: number;
  isDark: boolean;
  selectedClusterKey: number | null;
  hoveredClusterKey: number | null;
  onProjectedMarkers: (markers: ProjectedEraMarker[]) => void;
}

/**
 * Projects a world `(wx, wz)` coordinate onto the flat 2D orthographic sheet
 * mirroring the raw WebGL2 minimalist editorial line-art renderer.
 */
export function projectFallbackPoint(
  wx: number,
  _wy: number,
  wz: number,
  anchorX: number,
  anchorZ: number,
  pxPerWorld: number,
  width: number,
  height: number,
): {x: number; y: number} {
  return {
    x: width * 0.5 + (wx - anchorX) * pxPerWorld,
    y: height * 0.5 + (wz - anchorZ) * pxPerWorld,
  };
}

/**
 * Lightweight 2D Canvas minimalist line-art fallback rendered automatically when
 * WebGL2 is unavailable (e.g., jsdom tests, headless environments, or GPU context loss).
 */
export function TimelineValleyFallbackCanvas({
  geometry,
  cam,
  width,
  height,
  isDark,
  selectedClusterKey,
  hoveredClusterKey,
  onProjectedMarkers,
}: TimelineValleyFallbackCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const ortho = computeValleyOrthoView(cam, geometry, width, height);
    const anchorX = ortho.centerX;
    const anchorZ = ortho.centerZ;
    const pxPerWorld = ortho.pxPerWorld;

    const projected: ProjectedEraMarker[] = geometry.eraNodes.map(node => {
      const ringR = 0.32 + node.prominence * 0.1;
      const sp = projectFallbackPoint(
        node.x,
        0,
        node.z - ringR - 0.08,
        anchorX,
        anchorZ,
        pxPerWorld,
        width,
        height,
      );
      return {
        clusterKey: node.cluster.key,
        eraIndex: node.index,
        screenX: sp.x,
        screenY: sp.y,
        bankSide: node.bankSide,
        visible:
          sp.x >= -120 &&
          sp.x <= width + 120 &&
          sp.y >= -60 &&
          sp.y <= height + 60,
        depth: 0.5,
      };
    });
    onProjectedMarkers(projected);

    const canvas = canvasRef.current;
    if (
      !canvas ||
      (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))
    ) {
      return;
    }

    const dpr =
      typeof window !== 'undefined'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : 1;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));

    let ctx: CanvasRenderingContext2D | null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) {
      return;
    }

    const palette = resolveValleyThemePalette(isDark);
    ctx.save();
    ctx.scale(dpr, dpr);

    // Pure flat archival drafting paper (#FAF7F2 / #12100E)
    ctx.fillStyle = palette.backgroundHex;
    ctx.fillRect(0, 0, width, height);

    if (geometry.samples.length >= 2) {
      // Sparse outer flank monoline contour hairlines
      const contourOffsets = [5.8, 8.6];
      for (let b = 0; b < contourOffsets.length; b++) {
        const offset = contourOffsets[b];
        for (const sign of [-1, 1] as const) {
          ctx.beginPath();
          for (let i = 0; i < geometry.samples.length; i++) {
            const sp = geometry.samples[i];
            const p = projectFallbackPoint(
              sp.x + sign * (sp.riverHalfWidth + offset),
              0,
              sp.z,
              anchorX,
              anchorZ,
              pxPerWorld,
              width,
              height,
            );
            if (i === 0) {
              ctx.moveTo(p.x, p.y);
            } else {
              ctx.lineTo(p.x, p.y);
            }
          }
          ctx.strokeStyle = palette.contourInkHex;
          ctx.globalAlpha = 0.12;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // Serene flat translucent atlas-teal river ribbon
      ctx.beginPath();
      for (let i = 0; i < geometry.samples.length; i++) {
        const sp = geometry.samples[i];
        const p = projectFallbackPoint(
          sp.x - sp.nx * sp.riverHalfWidth,
          0,
          sp.z - sp.nz * sp.riverHalfWidth,
          anchorX,
          anchorZ,
          pxPerWorld,
          width,
          height,
        );
        if (i === 0) {
          ctx.moveTo(p.x, p.y);
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      for (let i = geometry.samples.length - 1; i >= 0; i--) {
        const sp = geometry.samples[i];
        const p = projectFallbackPoint(
          sp.x + sp.nx * sp.riverHalfWidth,
          0,
          sp.z + sp.nz * sp.riverHalfWidth,
          anchorX,
          anchorZ,
          pxPerWorld,
          width,
          height,
        );
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.fillStyle = palette.riverShallowHex;
      ctx.globalAlpha = isDark ? 0.14 : 0.11;
      ctx.fill();

      // Razor-sharp dual espresso-ink monoline riverbanks
      ctx.strokeStyle = palette.riverBankInkHex;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Open paper-filled circular milestone medallions echoing ChronicleSundialIllustration
      ctx.globalAlpha = 1;
      for (const node of geometry.eraNodes) {
        const p = projectFallbackPoint(
          node.x,
          0,
          node.z,
          anchorX,
          anchorZ,
          pxPerWorld,
          width,
          height,
        );
        const isActive =
          selectedClusterKey === node.cluster.key ||
          hoveredClusterKey === node.cluster.key;
        const radius = isActive ? 7.5 : 5.5;

        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = palette.backgroundHex;
        ctx.fill();
        ctx.strokeStyle = isActive
          ? palette.accentTerracottaHex
          : palette.contourInkHex;
        ctx.lineWidth = isActive ? 1.8 : 1.4;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, isActive ? 3 : 2, 0, Math.PI * 2);
        ctx.fillStyle = isActive
          ? palette.accentTerracottaHex
          : palette.riverShallowHex;
        ctx.fill();
      }
    }

    ctx.restore();
  }, [
    geometry,
    cam,
    width,
    height,
    isDark,
    selectedClusterKey,
    hoveredClusterKey,
    onProjectedMarkers,
  ]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="timeline-valley-fallback-canvas"
      className="w-full h-full block pointer-events-none"
      aria-hidden="true"
    />
  );
}
