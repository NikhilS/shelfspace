import type {ScatterPoint} from '../../hooks/useConstellationData';
import {
  CONSTELLATION_WORLD_HALF_X,
  CONSTELLATION_WORLD_HALF_Y,
  type CrossClusterBridge,
  type Point2D,
  type SemanticWebEdge,
} from '../../lib/clustering';
import {
  OFFSCREEN_WORLD_HALF_X,
  OFFSCREEN_WORLD_HALF_Y,
  getOrBuildStaticWorldLayer,
  renderDirectNebulaAndWebFallback,
  traceSmoothClosedHull,
} from './constellationWorldCache';
import {
  type ClusterGeometry,
  type ConstellationColorLens,
  type SemanticLodWeights,
  type StippleGrain,
  getClusterColor,
  hexToRgba,
  resolveStarLensColor,
} from './types';

export {traceSmoothClosedHull};

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
}

export interface RenderConstellationParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
  isDark: boolean;
  cam: {x: number; y: number; zoom: number};
  lod?: SemanticLodWeights;
  colorLens?: ConstellationColorLens;
  genreIndexMap?: Map<string, number>;
  plotData: ScatterPoint[];
  clustersGeometry: ClusterGeometry[];
  crossClusterBridges?: CrossClusterBridge[];
  semanticWebEdges?: SemanticWebEdge[];
  paperStipples: StippleGrain[];
  selectedStarId: string | null;
  selectedStar: ScatterPoint | null;
  activeClusterId: number | null;
  hoveredStarId: string | null;
  matchingStarIds: Set<string> | null;
  statusMatchedIds?: Set<string> | null;
  starById: Map<string, {point: ScatterPoint; index: number}>;
  worldToScreen: (
    wx: number,
    wy: number,
    cam: {x: number; y: number; zoom: number},
    width: number,
    height: number,
  ) => Point2D;
  getBaseScale: (width: number, height: number) => number;
}

export function renderConstellationFrame({
  ctx,
  width,
  height,
  dpr,
  isDark,
  cam,
  lod,
  colorLens = 'themes',
  genreIndexMap = new Map<string, number>(),
  plotData,
  clustersGeometry,
  crossClusterBridges = [],
  semanticWebEdges = [],
  paperStipples,
  selectedStarId,
  selectedStar,
  activeClusterId,
  hoveredStarId,
  matchingStarIds,
  statusMatchedIds = null,
  starById,
  worldToScreen,
  getBaseScale,
}: RenderConstellationParams): void {
  ctx.save();
  ctx.scale(dpr, dpr);

  const canvasBg = isDark ? '#161310' : '#FAF7F2';
  const accentTerracotta = isDark ? '#FB923C' : '#9A3412';
  const accentBrass = isDark ? '#D9A85F' : '#8A6232';
  const mutedStone = isDark ? '#9C948A' : '#78716C';

  // LAYER 1: Quiet Warm Archival Paper / Espresso Obsidian Plate
  ctx.fillStyle = canvasBg;
  ctx.fillRect(0, 0, width, height);

  const worldScale = getBaseScale(width, height) * cam.zoom;
  const plateHalfX = CONSTELLATION_WORLD_HALF_X + 12;
  const plateHalfY = CONSTELLATION_WORLD_HALF_Y + 10;
  const plateTL = worldToScreen(-plateHalfX, -plateHalfY, cam, width, height);
  const plateBR = worldToScreen(plateHalfX, plateHalfY, cam, width, height);
  const plateW = plateBR.x - plateTL.x;
  const plateH = plateBR.y - plateTL.y;

  // Whisper-quiet archival plate border, margin ticks & celestial declination grid
  ctx.save();
  ctx.strokeStyle = isDark
    ? 'rgba(214, 206, 190, 0.08)'
    : 'rgba(120, 113, 108, 0.13)';
  ctx.lineWidth = 0.85;
  ctx.strokeRect(plateTL.x, plateTL.y, plateW, plateH);

  // Subtle tick graduations along plate perimeter (matching ArchivalWorldMapSvg)
  const xTicks = [-120, -60, 0, 60, 120];
  const yTicks = [-60, 0, 60];
  ctx.beginPath();
  for (const tx of xTicks) {
    const topPt = worldToScreen(tx, -plateHalfY, cam, width, height);
    const botPt = worldToScreen(tx, plateHalfY, cam, width, height);
    ctx.moveTo(topPt.x, topPt.y);
    ctx.lineTo(topPt.x, topPt.y + 5);
    ctx.moveTo(botPt.x, botPt.y);
    ctx.lineTo(botPt.x, botPt.y - 5);
  }
  for (const ty of yTicks) {
    const leftPt = worldToScreen(-plateHalfX, ty, cam, width, height);
    const rightPt = worldToScreen(plateHalfX, ty, cam, width, height);
    ctx.moveTo(leftPt.x, leftPt.y);
    ctx.lineTo(leftPt.x + 5, leftPt.y);
    ctx.moveTo(rightPt.x, rightPt.y);
    ctx.lineTo(rightPt.x - 5, rightPt.y);
  }
  ctx.stroke();

  // Faint dotted equatorial & prime-meridian reference lines inside the plate
  ctx.setLineDash([2, 7]);
  ctx.strokeStyle = isDark
    ? 'rgba(214, 206, 190, 0.055)'
    : 'rgba(120, 113, 108, 0.085)';
  ctx.lineWidth = 0.7;
  const originPt = worldToScreen(0, 0, cam, width, height);
  ctx.beginPath();
  ctx.moveTo(plateTL.x, originPt.y);
  ctx.lineTo(plateBR.x, originPt.y);
  ctx.moveTo(originPt.x, plateTL.y);
  ctx.lineTo(originPt.x, plateBR.y);
  ctx.stroke();

  // Subtle archival celestial dome ellipse framing the open sky
  ctx.setLineDash([]);
  ctx.strokeStyle = isDark
    ? 'rgba(214, 206, 190, 0.04)'
    : 'rgba(120, 113, 108, 0.065)';
  ctx.lineWidth = 0.75;
  ctx.beginPath();
  ctx.ellipse(
    originPt.x,
    originPt.y,
    plateHalfX * 0.92 * worldScale,
    plateHalfY * 0.92 * worldScale,
    0,
    0,
    Math.PI * 2,
  );
  ctx.stroke();
  ctx.restore();

  // Quiet parallax micro-stipple background texture
  const parallaxCam = {
    x: cam.x * 0.22,
    y: cam.y * 0.22,
    zoom: 1 + (cam.zoom - 1) * 0.14,
  };
  for (const grain of paperStipples) {
    const sp = worldToScreen(grain.x, grain.y, parallaxCam, width, height);
    if (sp.x < -8 || sp.x > width + 8 || sp.y < -8 || sp.y > height + 8) {
      continue;
    }
    ctx.fillStyle = isDark
      ? `rgba(214, 206, 190, ${grain.alpha})`
      : `rgba(120, 113, 108, ${grain.alpha * 1.1})`;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, grain.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  const screenPts: Point2D[] = plotData.map(p =>
    worldToScreen(p.x, p.y, cam, width, height),
  );

  const hoveredEntry = hoveredStarId ? starById.get(hoveredStarId) : undefined;
  const hoveredStar = hoveredEntry?.point ?? null;

  const focusedClusterId =
    activeClusterId !== null
      ? activeClusterId
      : selectedStar
        ? selectedStar.clusterId
        : null;
  const hasSearchFilter = matchingStarIds !== null && matchingStarIds.size > 0;
  const hasStatusFilter = statusMatchedIds !== null;

  const selectedNeighborMap = new Map<string, number>();
  if (selectedStar) {
    for (const nb of selectedStar.neighbors) {
      selectedNeighborMap.set(nb.bookId, nb.similarity);
    }
  }

  const hoveredNeighborSet = new Set<string>();
  if (hoveredStar && !selectedStar) {
    for (const nb of hoveredStar.neighbors.slice(0, 3)) {
      hoveredNeighborSet.add(nb.bookId);
    }
  }

  // LAYER 2: Offscreen-Cached Pruned Asterisms & Focus-Only Contour
  const cachedWorldCanvas = getOrBuildStaticWorldLayer(
    plotData,
    clustersGeometry,
    semanticWebEdges,
    isDark,
    focusedClusterId,
    colorLens,
  );

  if (cachedWorldCanvas && typeof ctx.drawImage === 'function') {
    const topLeft = worldToScreen(
      -OFFSCREEN_WORLD_HALF_X,
      -OFFSCREEN_WORLD_HALF_Y,
      cam,
      width,
      height,
    );
    const bottomRight = worldToScreen(
      OFFSCREEN_WORLD_HALF_X,
      OFFSCREEN_WORLD_HALF_Y,
      cam,
      width,
      height,
    );
    ctx.save();
    ctx.globalAlpha = lod ? lod.nebulaAlphaMultiplier : 1;
    ctx.drawImage(
      cachedWorldCanvas,
      topLeft.x,
      topLeft.y,
      bottomRight.x - topLeft.x,
      bottomRight.y - topLeft.y,
    );
    ctx.restore();
  } else {
    renderDirectNebulaAndWebFallback({
      ctx,
      width,
      height,
      isDark,
      cam,
      worldScale,
      focusedClusterId,
      colorLens,
      clustersGeometry,
      semanticWebEdges,
      screenPts,
      worldToScreen,
    });
  }

  // LAYER 3: On-Demand Cross-Theme Bridges (visible only when a theme is focused or star hovered)
  if (!selectedStar && (focusedClusterId !== null || hoveredStarId !== null)) {
    ctx.save();
    for (let bIdx = 0; bIdx < crossClusterBridges.length; bIdx++) {
      const bridge = crossClusterBridges[bIdx];
      const pStart = screenPts[bridge.sourceIndex];
      const pEnd = screenPts[bridge.targetIndex];
      const ptStart = plotData[bridge.sourceIndex];
      const ptEnd = plotData[bridge.targetIndex];
      if (!pStart || !pEnd || !ptStart || !ptEnd) {
        continue;
      }

      const idStart = ptStart.id || ptStart.book.id;
      const idEnd = ptEnd.id || ptEnd.book.id;
      const isHoveredBridge =
        hoveredStarId !== null &&
        (hoveredStarId === idStart || hoveredStarId === idEnd);
      const isClusterFocusedBridge =
        focusedClusterId !== null &&
        (bridge.sourceClusterId === focusedClusterId ||
          bridge.targetClusterId === focusedClusterId);

      if (!isClusterFocusedBridge && !isHoveredBridge) {
        continue;
      }

      const dx = pEnd.x - pStart.x;
      const dy = pEnd.y - pStart.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) {
        continue;
      }

      const nx = -dy / dist;
      const ny = dx / dist;
      const bendSign = bIdx % 2 === 0 ? 1 : -1;
      const arcOffset = Math.min(44, dist * 0.16) * bendSign;
      const ctrlX = (pStart.x + pEnd.x) * 0.5 + nx * arcOffset;
      const ctrlY = (pStart.y + pEnd.y) * 0.5 + ny * arcOffset;

      const bridgeAlpha = isHoveredBridge ? 0.65 : 0.42;
      const colorStart =
        bridge.sourceClusterId >= 0
          ? getClusterColor(bridge.sourceClusterId, isDark)
          : accentBrass;
      const colorEnd =
        bridge.targetClusterId >= 0
          ? getClusterColor(bridge.targetClusterId, isDark)
          : accentTerracotta;

      const bridgeGrad = ctx.createLinearGradient(
        pStart.x,
        pStart.y,
        pEnd.x,
        pEnd.y,
      );
      bridgeGrad.addColorStop(0, hexToRgba(colorStart, bridgeAlpha));
      bridgeGrad.addColorStop(1, hexToRgba(colorEnd, bridgeAlpha));

      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = bridgeGrad;
      ctx.lineWidth = isHoveredBridge ? 1.35 : 1.05;
      ctx.beginPath();
      ctx.moveTo(pStart.x, pStart.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, pEnd.x, pEnd.y);
      ctx.stroke();

      if (dist > 78) {
        const midX = 0.25 * pStart.x + 0.5 * ctrlX + 0.25 * pEnd.x;
        const midY = 0.25 * pStart.y + 0.5 * ctrlY + 0.25 * pEnd.y;
        const pctLabel = `${Math.round(bridge.similarity * 100)}%`;

        ctx.save();
        ctx.setLineDash([]);
        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        const textW = ctx.measureText(pctLabel).width;
        const boxW = textW + 8;
        const boxH = 14;

        ctx.fillStyle = isDark
          ? 'rgba(26, 23, 20, 0.94)'
          : 'rgba(255, 255, 255, 0.95)';
        ctx.strokeStyle = hexToRgba(accentTerracotta, isDark ? 0.45 : 0.35);
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.roundRect(midX - boxW * 0.5, midY - boxH * 0.5, boxW, boxH, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isDark ? '#F5F2EB' : '#9A3412';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pctLabel, midX, midY + 0.5);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // LAYER 3.5: Gentle Hover Kinship Preview Arcs (when hovering a star without selection)
  if (!selectedStar && hoveredStar && hoveredEntry) {
    const pStart = screenPts[hoveredEntry.index];
    ctx.save();
    for (
      let nIdx = 0;
      nIdx < Math.min(3, hoveredStar.neighbors.length);
      nIdx++
    ) {
      const nb = hoveredStar.neighbors[nIdx];
      const targetEntry = starById.get(nb.bookId);
      if (!targetEntry) {
        continue;
      }
      const pEnd = screenPts[targetEntry.index];
      const dx = pEnd.x - pStart.x;
      const dy = pEnd.y - pStart.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 4) {
        continue;
      }
      const nx = -dy / dist;
      const ny = dx / dist;
      const arcOffset = Math.min(36, dist * 0.15) * (nIdx % 2 === 0 ? 1 : -1);
      const ctrlX = (pStart.x + pEnd.x) * 0.5 + nx * arcOffset;
      const ctrlY = (pStart.y + pEnd.y) * 0.5 + ny * arcOffset;

      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = hexToRgba(accentTerracotta, isDark ? 0.45 : 0.36);
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(pStart.x, pStart.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, pEnd.x, pEnd.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // LAYER 4: Selected Book Terracotta & Brass Kinship Arcs
  if (selectedStar) {
    const selectedEntry = starById.get(selectedStar.id || selectedStar.book.id);
    if (selectedEntry) {
      const pStart = screenPts[selectedEntry.index];

      for (let nIdx = 0; nIdx < selectedStar.neighbors.length; nIdx++) {
        const nb = selectedStar.neighbors[nIdx];
        const targetEntry = starById.get(nb.bookId);
        if (!targetEntry) {
          continue;
        }

        const pEnd = screenPts[targetEntry.index];
        const dx = pEnd.x - pStart.x;
        const dy = pEnd.y - pStart.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 2) {
          continue;
        }

        const nx = -dy / dist;
        const ny = dx / dist;
        const bendSign = nIdx % 2 === 0 ? 1 : -1;
        const arcOffset = Math.min(48, dist * 0.19) * bendSign;
        const ctrlX = (pStart.x + pEnd.x) * 0.5 + nx * arcOffset;
        const ctrlY = (pStart.y + pEnd.y) * 0.5 + ny * arcOffset;

        ctx.save();
        ctx.strokeStyle = hexToRgba(accentTerracotta, isDark ? 0.14 : 0.1);
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(pStart.x, pStart.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, pEnd.x, pEnd.y);
        ctx.stroke();

        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = nIdx === 0 ? accentTerracotta : accentBrass;
        ctx.lineWidth = nIdx === 0 ? 1.65 : 1.2;
        ctx.beginPath();
        ctx.moveTo(pStart.x, pStart.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, pEnd.x, pEnd.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // LAYER 5: Crisp Engraving Book Stars & 4-Point Landmark Diamonds (Zero Blurry Halos)
  const anchorStarSet = new Set<number>();
  for (const cluster of clustersGeometry) {
    if (cluster.anchorIndices) {
      for (const aIdx of cluster.anchorIndices) {
        anchorStarSet.add(aIdx);
      }
    }
  }

  const defaultStarBase =
    plotData.length > 500 ? 3.35 : plotData.length > 180 ? 3.75 : 4.2;
  const starScaleMult = lod ? lod.starScaleMultiplier : 1;

  for (let i = 0; i < plotData.length; i++) {
    const pt = plotData[i];
    const sp = screenPts[i];
    if (sp.x < -30 || sp.x > width + 30 || sp.y < -30 || sp.y > height + 30) {
      continue;
    }

    const id = pt.id || pt.book.id;
    const isSelected = id === selectedStarId;
    const isHovered = id === hoveredStarId;
    const isNeighbor = selectedNeighborMap.has(id);
    const isHoverNeighbor = hoveredNeighborSet.has(id);
    const isSearchMatch = matchingStarIds ? matchingStarIds.has(id) : false;
    const isStatusMatch = statusMatchedIds ? statusMatchedIds.has(id) : true;
    const isLandmark = anchorStarSet.has(i);

    const {blended: rawColor} = resolveStarLensColor(
      pt,
      colorLens,
      isDark,
      genreIndexMap,
    );

    const hasSecondaryAffinity =
      colorLens === 'themes' &&
      typeof pt.secondaryClusterId === 'number' &&
      pt.secondaryClusterId >= 0 &&
      typeof pt.secondaryWeight === 'number' &&
      pt.secondaryWeight >= 0.14;

    let alpha = 1;
    let useMutedColor = false;

    if (hasStatusFilter && !isStatusMatch && !isSelected) {
      alpha = 0.14;
      useMutedColor = true;
    } else if (hasSearchFilter && !isSearchMatch && !isSelected) {
      alpha = 0.16;
      useMutedColor = true;
    } else if (selectedStarId) {
      if (!isSelected && !isNeighbor && !isHovered) {
        alpha = pt.clusterId === selectedStar?.clusterId ? 0.45 : 0.18;
      }
    } else if (
      focusedClusterId !== null &&
      pt.clusterId !== focusedClusterId &&
      !isHovered &&
      !isHoverNeighbor
    ) {
      alpha =
        hasSecondaryAffinity && pt.secondaryClusterId === focusedClusterId
          ? 0.65
          : 0.2;
    }

    const baseColor = useMutedColor ? mutedStone : rawColor;

    const rawRadius = isSelected
      ? 6.5
      : isHovered
        ? 5.6
        : isNeighbor || isSearchMatch
          ? 4.9
          : isHoverNeighbor
            ? 4.5
            : Math.max(
                3.0,
                Math.min(5.8, defaultStarBase * Math.pow(cam.zoom, 0.22)),
              );

    const coreRadius =
      isSelected || isHovered ? rawRadius : rawRadius * starScaleMult;

    // Focus / Match / Selection Crisp Hairline Rings
    if (isSearchMatch && !isSelected) {
      ctx.strokeStyle = accentBrass;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, coreRadius + 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    if ((isNeighbor || isHoverNeighbor) && !isSelected) {
      ctx.strokeStyle = hexToRgba(accentTerracotta, isNeighbor ? 0.9 : 0.55);
      ctx.lineWidth = isNeighbor ? 1.35 : 1.05;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, coreRadius + 3.8, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (isHovered && !isSelected) {
      ctx.strokeStyle = hexToRgba(baseColor, 0.55);
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, coreRadius + 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (isSelected) {
      ctx.save();
      ctx.strokeStyle = accentTerracotta;
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, coreRadius + 5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = hexToRgba(accentTerracotta, isDark ? 0.6 : 0.48);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, coreRadius + 9.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (
      isLandmark &&
      !isSelected &&
      !isHovered &&
      alpha > 0.35 &&
      starScaleMult > 0.65
    ) {
      // Crisp 4-point archival engraving diamond for landmark cluster books
      const outerR = coreRadius * 1.95;
      const innerR = coreRadius * 0.64;

      ctx.save();
      drawFourPointStar(ctx, sp.x, sp.y, outerR + 1.4, innerR + 0.8);
      ctx.fillStyle = hexToRgba(canvasBg, 0.95 * alpha);
      ctx.fill();

      drawFourPointStar(ctx, sp.x, sp.y, outerR, innerR);
      ctx.fillStyle = hexToRgba(baseColor, alpha);
      ctx.fill();

      if (isDark && alpha > 0.5) {
        ctx.fillStyle = `rgba(250, 247, 242, ${0.5 * alpha})`;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, Math.max(0.9, coreRadius * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    // Crisp paper/obsidian knockout ring so asterism hairlines break cleanly around every star
    ctx.fillStyle = hexToRgba(canvasBg, 0.96 * Math.min(1, alpha + 0.15));
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, coreRadius + 1.35, 0, Math.PI * 2);
    ctx.fill();

    // Solid saturated jewel/gouache ink core (no milky center dot bleaching out resting stars)
    ctx.fillStyle = hexToRgba(baseColor, alpha);
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, coreRadius, 0, Math.PI * 2);
    ctx.fill();

    // Specular pinpoint reserved strictly for selected or hovered stars
    if ((isSelected || isHovered) && alpha > 0.45) {
      ctx.fillStyle = isDark
        ? `rgba(250, 247, 242, ${0.85 * alpha})`
        : `rgba(255, 255, 255, ${0.88 * alpha})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, coreRadius * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}
