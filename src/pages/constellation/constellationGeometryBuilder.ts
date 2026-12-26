import type {ScatterPoint} from '../../hooks/useConstellationData';
import {
  CONSTELLATION_WORLD_HALF_X,
  CONSTELLATION_WORLD_HALF_Y,
  type Point2D,
  type SemanticNeighborIndex,
  type SemanticWebEdge,
  computeClusterMST,
  computePaddedConvexHull,
  computeUnifiedSemanticWeb,
  createSeededRng,
} from '../../lib/clustering';
import {
  type ClusterGeometry,
  type StippleGrain,
  getClusterColor,
} from './types';

export function buildPaperStipples(seed = 90210): StippleGrain[] {
  const rng = createSeededRng(seed);
  return Array.from({length: 165}, () => ({
    x: (rng() - 0.5) * 440,
    y: (rng() - 0.5) * 290,
    radius: 0.45 + rng() * 0.65,
    alpha: 0.045 + rng() * 0.085,
  }));
}

export function buildStarByIdMap(
  plotData: ScatterPoint[],
): Map<string, {point: ScatterPoint; index: number}> {
  const map = new Map<string, {point: ScatterPoint; index: number}>();
  plotData.forEach((point, index) => {
    const id = point.id || point.book.id;
    map.set(id, {point, index});
  });
  return map;
}

/**
 * Selects an uncluttered perimeter or low-density pocket for an unboxed theme title
 * so typography floats gracefully alongside its constellation rather than covering core stars.
 */
function computeClusterLabelAnchor(
  clusterPts: readonly Point2D[],
  allWorldPoints: readonly Point2D[],
  centroid: Point2D,
): Point2D {
  if (clusterPts.length === 0) {
    return centroid;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of clusterPts) {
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

  const spanX = Math.max(10, maxX - minX);
  const spanY = Math.max(10, maxY - minY);
  const marginX = CONSTELLATION_WORLD_HALF_X - 10;
  const marginY = CONSTELLATION_WORLD_HALF_Y - 8;

  // Prefer gentle perimeter pockets above or below the constellation silhouette
  const candidates: Array<{pt: Point2D; bias: number}> = [
    {pt: {x: centroid.x, y: minY - 6.5}, bias: 2.6},
    {pt: {x: centroid.x, y: maxY + 6.5}, bias: 2.1},
    {pt: {x: centroid.x - spanX * 0.25, y: minY - 5.5}, bias: 1.8},
    {pt: {x: centroid.x + spanX * 0.25, y: minY - 5.5}, bias: 1.8},
    {pt: {x: centroid.x - spanX * 0.25, y: maxY + 5.5}, bias: 1.5},
    {pt: {x: centroid.x + spanX * 0.25, y: maxY + 5.5}, bias: 1.5},
    {pt: {x: centroid.x, y: centroid.y - spanY * 0.35}, bias: 0.9},
    {pt: {x: centroid.x, y: centroid.y + spanY * 0.35}, bias: 0.7},
    {pt: centroid, bias: 0},
  ];

  let bestPoint = centroid;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const cx = Math.max(-marginX, Math.min(marginX, cand.pt.x));
    const cy = Math.max(-marginY, Math.min(marginY, cand.pt.y));

    let minStarDist = Infinity;
    let nearbyCount = 0;
    for (let i = 0; i < allWorldPoints.length; i++) {
      const p = allWorldPoints[i];
      const dx = (p.x - cx) * 0.75;
      const dy = (p.y - cy) * 1.25;
      const d = Math.hypot(dx, dy);
      if (d < minStarDist) {
        minStarDist = d;
      }
      if (d < 10) {
        nearbyCount += 1;
      }
    }

    const distFromCentroid = Math.hypot(cx - centroid.x, cy - centroid.y);
    const clearanceScore = Math.min(14, minStarDist) * 1.35;
    const score =
      clearanceScore - nearbyCount * 3.2 - distFromCentroid * 0.08 + cand.bias;

    if (score > bestScore) {
      bestScore = score;
      bestPoint = {x: cx, y: cy};
    }
  }

  return bestPoint;
}

export function buildClustersGeometry(
  plotData: ScatterPoint[],
  clusterNames: Record<number, string>,
  clusterTheses: Record<number, string>,
  isDark = false,
): ClusterGeometry[] {
  const grouped = new Map<number, number[]>();
  const allWorldPoints: Point2D[] = plotData.map(p => ({x: p.x, y: p.y}));

  plotData.forEach((p, idx) => {
    if (p.clusterId < 0) {
      return;
    }
    const list = grouped.get(p.clusterId);
    if (list) {
      list.push(idx);
    } else {
      grouped.set(p.clusterId, [idx]);
    }
  });

  const result: ClusterGeometry[] = [];
  const sortedClusterIds = Array.from(grouped.keys()).sort((a, b) => a - b);

  for (const cid of sortedClusterIds) {
    const indices = grouped.get(cid) || [];
    if (indices.length === 0) {
      continue;
    }

    const clusterPts = indices.map(i => allWorldPoints[i]);
    let sumX = 0;
    let sumY = 0;
    const genreCounts = new Map<string, number>();

    for (const idx of indices) {
      sumX += allWorldPoints[idx].x;
      sumY += allWorldPoints[idx].y;
      const genre = plotData[idx].book.primaryGenre;
      if (genre) {
        genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
      }
    }

    const centroid = {
      x: sumX / indices.length,
      y: sumY / indices.length,
    };

    const mstEdges = computeClusterMST(allWorldPoints, indices);

    // Promote central & well-connected books as subtle 4-point engraving landmarks
    const degreeByIdx = new Map<number, number>();
    for (const [u, v] of mstEdges) {
      degreeByIdx.set(u, (degreeByIdx.get(u) ?? 0) + 1);
      degreeByIdx.set(v, (degreeByIdx.get(v) ?? 0) + 1);
    }

    const maxAnchors = indices.length >= 16 ? 3 : indices.length >= 6 ? 2 : 1;
    const anchorIndices = [...indices]
      .sort((a, b) => {
        const degDiff = (degreeByIdx.get(b) ?? 0) - (degreeByIdx.get(a) ?? 0);
        const da = Math.hypot(
          allWorldPoints[a].x - centroid.x,
          allWorldPoints[a].y - centroid.y,
        );
        const db = Math.hypot(
          allWorldPoints[b].x - centroid.x,
          allWorldPoints[b].y - centroid.y,
        );
        return da - db - degDiff * 3.5;
      })
      .slice(0, maxAnchors);

    const hullPoints = computePaddedConvexHull(clusterPts, 8.2);
    const labelAnchor = computeClusterLabelAnchor(
      clusterPts,
      allWorldPoints,
      centroid,
    );
    const dominantGenres = Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([g]) => g);

    result.push({
      clusterId: cid,
      name: clusterNames[cid] || `Theme ${cid + 1}`,
      thesis: clusterTheses[cid],
      color: getClusterColor(cid, isDark),
      centroid,
      labelAnchor,
      pointIndices: indices,
      mstEdges,
      hullPoints,
      dominantGenres,
      anchorIndices,
    });
  }

  return result;
}

export function buildConstellationSemanticWebEdges(
  plotData: ScatterPoint[],
  starById: Map<string, {point: ScatterPoint; index: number}>,
  propSemanticWebEdges?: SemanticWebEdge[],
): SemanticWebEdge[] {
  if (propSemanticWebEdges && propSemanticWebEdges.length > 0) {
    return propSemanticWebEdges;
  }
  const allWorldPoints: Point2D[] = plotData.map(p => ({x: p.x, y: p.y}));
  const clusterIds = plotData.map(p => p.clusterId);
  const neighborIndexLists: SemanticNeighborIndex[][] = plotData.map(p =>
    (p.neighbors || [])
      .map(nb => {
        const target = starById.get(nb.bookId);
        if (!target) {
          return null;
        }
        return {
          index: target.index,
          similarity: nb.similarity,
        };
      })
      .filter((item): item is SemanticNeighborIndex => item !== null),
  );
  return computeUnifiedSemanticWeb(
    allWorldPoints,
    clusterIds,
    neighborIndexLists,
  );
}
