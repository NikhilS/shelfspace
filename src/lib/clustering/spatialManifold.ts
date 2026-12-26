import type {Point2D, SoftClusterMembership} from './types';

export const CONSTELLATION_WORLD_HALF_X = 148;
export const CONSTELLATION_WORLD_HALF_Y = 92;
export const CONSTELLATION_LAYOUT_VERSION = 2;

function hashPairDeterministic(a: number, b: number): number {
  let h = (Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  return h / 4294967296;
}

function interpolateQuantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  if (sorted.length === 1) {
    return sorted[0];
  }
  const clamped = Math.max(0, Math.min(1, q));
  const pos = clamped * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, Math.ceil(pos));
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function softCompressOutlier(
  normalized: number,
  knee = 1.04,
  ceiling = 1.18,
): number {
  const absVal = Math.abs(normalized);
  if (absVal <= knee) {
    return normalized;
  }
  const excess = absVal - knee;
  const headroom = Math.max(1e-4, ceiling - knee);
  const compressed = knee + headroom * Math.tanh(excess / headroom);
  return normalized < 0 ? -compressed : compressed;
}

/**
 * Open Starfield Continuum Layout Engine (16:10 Widescreen Sky):
 * 1. Aligns the cloud's principal semantic axis horizontally via 2D PCA and normalizes
 *    with robust P5-P95 quantiles + soft hyperbolic outlier compression so one outlier
 *    book can never crush the library into a center knot.
 * 2. Applies organic, radius-aware cluster breathing with subtle golden-angle asymmetry
 *    while letting high-bridge frontier books drift naturally into open sky between themes.
 * 3. Decompresses dense cores and applies deterministic organic star scatter so clusters
 *    feel organically chaotic rather than uniform foam bubbles.
 * 4. Runs spatial-grid-accelerated pairwise relaxation with variable per-pair breathing
 *    room and soft widescreen landscape containment.
 */
export function normalizeAndRelaxPositions(
  rawPoints: Point2D[],
  options?: {
    range?: number;
    rangeX?: number;
    rangeY?: number;
    minDistance?: number;
    iterations?: number;
    clusterIds?: number[];
    secondaryClusterIds?: number[];
    secondaryWeights?: number[];
  },
): Point2D[] {
  const n = rawPoints.length;
  if (n === 0) {
    return [];
  }
  if (n === 1) {
    return [{x: 0, y: 0}];
  }

  const targetRangeY =
    options?.rangeY ?? options?.range ?? CONSTELLATION_WORLD_HALF_Y;
  const targetRangeX =
    options?.rangeX ?? options?.range ?? CONSTELLATION_WORLD_HALF_X;
  const clusterIds = options?.clusterIds;
  const secondaryClusterIds = options?.secondaryClusterIds;
  const secondaryWeights = options?.secondaryWeights;

  const defaultMinDist = Math.max(
    5.0,
    Math.min(13.5, 92 / Math.sqrt(Math.max(1, n))),
  );
  const minDistance = options?.minDistance ?? defaultMinDist;
  const iterations = options?.iterations ?? 58;

  // Stage 1: Principal-axis landscape alignment & robust P5-P95 normalization
  let meanX = 0;
  let meanY = 0;
  let rawMinX = Infinity;
  let rawMaxX = -Infinity;
  let rawMinY = Infinity;
  let rawMaxY = -Infinity;

  for (let i = 0; i < n; i++) {
    const p = rawPoints[i];
    meanX += p.x;
    meanY += p.y;
    if (p.x < rawMinX) {
      rawMinX = p.x;
    }
    if (p.x > rawMaxX) {
      rawMaxX = p.x;
    }
    if (p.y < rawMinY) {
      rawMinY = p.y;
    }
    if (p.y > rawMaxY) {
      rawMaxY = p.y;
    }
  }
  meanX /= n;
  meanY /= n;

  const rawMaxSpan = Math.max(rawMaxX - rawMinX, rawMaxY - rawMinY);
  let cosTheta = 1;
  let sinTheta = 0;

  if (n >= 5 && rawMaxSpan > 1e-5) {
    let cxx = 0;
    let cxy = 0;
    let cyy = 0;
    for (let i = 0; i < n; i++) {
      const dx = rawPoints[i].x - meanX;
      const dy = rawPoints[i].y - meanY;
      cxx += dx * dx;
      cxy += dx * dy;
      cyy += dy * dy;
    }
    if (Math.abs(cxx - cyy) > 1e-6 || Math.abs(cxy) > 1e-6) {
      const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      cosTheta = Math.cos(-theta);
      sinTheta = Math.sin(-theta);
    }
  }

  const rotated: Point2D[] = rawPoints.map(p => {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    return {
      x: dx * cosTheta - dy * sinTheta,
      y: dx * sinTheta + dy * cosTheta,
    };
  });

  const sortedX = rotated.map(p => p.x).sort((a, b) => a - b);
  const sortedY = rotated.map(p => p.y).sort((a, b) => a - b);

  const useRobustQuantiles = n >= 10;
  const loX = useRobustQuantiles
    ? interpolateQuantile(sortedX, 0.05)
    : sortedX[0];
  const hiX = useRobustQuantiles
    ? interpolateQuantile(sortedX, 0.95)
    : sortedX[sortedX.length - 1];
  const loY = useRobustQuantiles
    ? interpolateQuantile(sortedY, 0.05)
    : sortedY[0];
  const hiY = useRobustQuantiles
    ? interpolateQuantile(sortedY, 0.95)
    : sortedY[sortedY.length - 1];

  const spanX = Math.max(1e-6, hiX - loX);
  const spanY = Math.max(1e-6, hiY - loY);
  const midX = (loX + hiX) * 0.5;
  const midY = (loY + hiY) * 0.5;
  const maxSpan = Math.max(spanX, spanY);

  // Preserve organic cloud aspect while letting the sky expand across the 16:10 width
  const effectiveHalfX = Math.max(spanX * 0.5, maxSpan * 0.34);
  const effectiveHalfY = Math.max(spanY * 0.5, maxSpan * 0.3);
  const initialScaleX = targetRangeX * 0.84;
  const initialScaleY = targetRangeY * 0.84;

  const anchors: Point2D[] = rotated.map((p, idx) => {
    if (rawMaxSpan <= 1e-5) {
      const angle = idx * 2.399963229728653;
      const frac = Math.sqrt((idx + 0.5) / n);
      const jitterR = 0.85 + hashPairDeterministic(idx, 17) * 0.3;
      return {
        x: Math.cos(angle) * frac * targetRangeX * 0.55 * jitterR,
        y: Math.sin(angle) * frac * targetRangeY * 0.55 * jitterR,
      };
    }
    const nx = softCompressOutlier((p.x - midX) / effectiveHalfX);
    const ny = softCompressOutlier((p.y - midY) / effectiveHalfY);
    return {
      x: nx * initialScaleX,
      y: ny * initialScaleY,
    };
  });

  // Stage 2: Organic radius-aware cluster breathing & frontier bridge drift
  if (clusterIds && clusterIds.length === n) {
    const clusterGroups = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const cid = clusterIds[i];
      if (cid >= 0) {
        const list = clusterGroups.get(cid);
        if (list) {
          list.push(i);
        } else {
          clusterGroups.set(cid, [i]);
        }
      }
    }

    if (clusterGroups.size >= 2) {
      const clusters = Array.from(clusterGroups.entries()).map(
        ([cid, indices]) => {
          let sx = 0;
          let sy = 0;
          for (const idx of indices) {
            sx += anchors[idx].x;
            sy += anchors[idx].y;
          }
          const cx = sx / indices.length;
          const cy = sy / indices.length;

          let sqSum = 0;
          const dists: number[] = [];
          for (const idx of indices) {
            const d = Math.hypot(anchors[idx].x - cx, anchors[idx].y - cy);
            sqSum += d * d;
            dists.push(d);
          }
          dists.sort((a, b) => a - b);
          const rms = Math.sqrt(sqSum / Math.max(1, indices.length));
          const p85Radius = interpolateQuantile(dists, 0.85);
          const naturalRadius = Math.max(
            14,
            Math.min(54, rms * 1.1 + Math.sqrt(indices.length) * 2.15),
          );

          return {
            cid,
            indices,
            x: cx,
            y: cy,
            shiftX: 0,
            shiftY: 0,
            naturalRadius,
            p85Radius,
          };
        },
      );

      for (let pass = 0; pass < 16; pass++) {
        for (let a = 0; a < clusters.length; a++) {
          for (let b = a + 1; b < clusters.length; b++) {
            const ca = clusters[a];
            const cb = clusters[b];
            let dx = cb.x - ca.x;
            let dy = cb.y - ca.y;
            let dist = Math.hypot(dx, dy);
            const organicJitter =
              0.88 + hashPairDeterministic(ca.cid, cb.cid) * 0.28;
            const targetGap =
              ((ca.naturalRadius + cb.naturalRadius) * 0.86 +
                Math.max(13, minDistance * 1.7)) *
              organicJitter;

            if (dist < targetGap) {
              if (dist < 1e-4) {
                const angle =
                  (ca.cid * 2.39996 + cb.cid * 1.13) % (Math.PI * 2);
                dx = Math.cos(angle) * 0.01;
                dy = Math.sin(angle) * 0.01;
                dist = 0.01;
              }
              // Small asymmetric tangential twist keeps clusters scattered organically
              const twist =
                (hashPairDeterministic(ca.cid + 11, cb.cid + 29) - 0.5) * 0.34;
              const cosT = Math.cos(twist);
              const sinT = Math.sin(twist);
              const uxRaw = dx / dist;
              const uyRaw = dy / dist;
              const ux = uxRaw * cosT - uyRaw * sinT;
              const uy = uxRaw * sinT + uyRaw * cosT;

              const push = (targetGap - dist) * 0.28;
              // Gently favor horizontal separation to fill the 16:10 starfield naturally
              const pushX = ux * push * 1.12;
              const pushY = uy * push * 0.92;

              ca.x -= pushX;
              ca.y -= pushY;
              ca.shiftX -= pushX;
              ca.shiftY -= pushY;

              cb.x += pushX;
              cb.y += pushY;
              cb.shiftX += pushX;
              cb.shiftY += pushY;
            }
          }
        }
      }

      const centroidByCid = new Map<number, Point2D>();
      for (const c of clusters) {
        centroidByCid.set(c.cid, {x: c.x, y: c.y});
      }

      for (const c of clusters) {
        const origCx = c.x - c.shiftX;
        const origCy = c.y - c.shiftY;
        const denomR = Math.max(10, c.p85Radius);

        for (const idx of c.indices) {
          const distFromCore = Math.hypot(
            anchors[idx].x - origCx,
            anchors[idx].y - origCy,
          );
          const radialRatio = Math.min(1.5, distFromCore / denomR);
          const secWeight = secondaryWeights?.[idx] ?? 0;
          const secCid = secondaryClusterIds?.[idx] ?? -1;

          // Outer frontier & bridge stars lag behind rigid cluster shifts to create loose open frontiers
          const rigidity =
            secWeight >= 0.18
              ? Math.max(0.55, 0.92 - secWeight * 0.75)
              : radialRatio > 0.85
                ? 0.82
                : 1.0;

          anchors[idx].x += c.shiftX * rigidity;
          anchors[idx].y += c.shiftY * rigidity;

          // Pull genuine cross-theme bridge books gently toward open sky between both clusters
          if (secCid >= 0 && secCid !== c.cid && secWeight >= 0.2) {
            const secCentroid = centroidByCid.get(secCid);
            if (secCentroid) {
              const bridgePull = Math.min(0.32, (secWeight - 0.15) * 0.75);
              anchors[idx].x += (secCentroid.x - anchors[idx].x) * bridgePull;
              anchors[idx].y += (secCentroid.y - anchors[idx].y) * bridgePull;
            }
          }
        }
      }

      // Stage 3: Gentle radial core decompression within each cluster
      for (const c of clusters) {
        if (c.indices.length < 4) {
          continue;
        }
        let cx = 0;
        let cy = 0;
        for (const idx of c.indices) {
          cx += anchors[idx].x;
          cy += anchors[idx].y;
        }
        cx /= c.indices.length;
        cy /= c.indices.length;

        const rList = c.indices
          .map(idx => Math.hypot(anchors[idx].x - cx, anchors[idx].y - cy))
          .sort((a, b) => a - b);
        const r85 = Math.max(12, interpolateQuantile(rList, 0.85));

        for (const idx of c.indices) {
          const dx = anchors[idx].x - cx;
          const dy = anchors[idx].y - cy;
          const r = Math.hypot(dx, dy);
          if (r > 1e-4 && r < r85) {
            const t = r / r85;
            const expanded = r85 * Math.pow(t, 0.78);
            const scale = Math.min(1.3, expanded / r);
            anchors[idx].x = cx + dx * scale;
            anchors[idx].y = cy + dy * scale;
          }
        }
      }
    }
  }

  // Add subtle deterministic organic star scatter so dense zones never look grid-like
  if (n >= 6) {
    const jitterAmp = minDistance * 0.26;
    for (let i = 0; i < n; i++) {
      const angle = hashPairDeterministic(i, 73) * Math.PI * 2;
      const mag = (0.35 + hashPairDeterministic(i, 199) * 0.65) * jitterAmp;
      anchors[i].x += Math.cos(angle) * mag;
      anchors[i].y += Math.sin(angle) * mag;
    }
  }

  // Stage 4: Spatial-grid-accelerated pairwise relaxation with organic spacing variance
  const pts: Point2D[] = anchors.map(a => ({x: a.x, y: a.y}));
  const maxPairRadius = minDistance * 1.6;
  const cellSize = Math.max(4, maxPairRadius);

  for (let step = 0; step < iterations; step++) {
    const alpha = 1 - step / iterations;
    const springStrength = 0.062 * alpha;

    for (let i = 0; i < n; i++) {
      pts[i].x += (anchors[i].x - pts[i].x) * springStrength;
      pts[i].y += (anchors[i].y - pts[i].y) * springStrength;
    }

    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const gx = Math.floor(pts[i].x / cellSize);
      const gy = Math.floor(pts[i].y / cellSize);
      const key = `${gx}:${gy}`;
      const bucket = grid.get(key);
      if (bucket) {
        bucket.push(i);
      } else {
        grid.set(key, [i]);
      }
    }

    const pushFactor = 0.52 * (0.45 + 0.55 * alpha);

    for (let i = 0; i < n; i++) {
      const pi = pts[i];
      const gx = Math.floor(pi.x / cellSize);
      const gy = Math.floor(pi.y / cellSize);

      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get(`${gx + ox}:${gy + oy}`);
          if (!bucket) {
            continue;
          }
          for (let bIdx = 0; bIdx < bucket.length; bIdx++) {
            const j = bucket[bIdx];
            if (j <= i) {
              continue;
            }

            const pj = pts[j];
            let dx = pj.x - pi.x;
            let dy = pj.y - pi.y;

            const isCrossCluster =
              clusterIds !== undefined &&
              clusterIds[i] >= 0 &&
              clusterIds[j] >= 0 &&
              clusterIds[i] !== clusterIds[j];
            const organicVariance = 0.8 + hashPairDeterministic(i, j) * 0.52;
            const pairTargetDist =
              minDistance * organicVariance * (isCrossCluster ? 1.18 : 1.0);

            if (
              Math.abs(dx) >= pairTargetDist ||
              Math.abs(dy) >= pairTargetDist
            ) {
              continue;
            }

            let dist = Math.hypot(dx, dy);
            if (dist < pairTargetDist) {
              if (dist < 1e-4) {
                const angle = (i * 2.39996 + j * 0.71) % (Math.PI * 2);
                dx = Math.cos(angle) * 0.01;
                dy = Math.sin(angle) * 0.01;
                dist = 0.01;
              }
              const overlap = (pairTargetDist - dist) * pushFactor;
              const ux = dx / dist;
              const uy = dy / dist;
              pi.x -= ux * overlap;
              pi.y -= uy * overlap;
              pj.x += ux * overlap;
              pj.y += uy * overlap;
            }
          }
        }
      }
    }
  }

  // Stage 5: Center & soft-fit within the 16:10 widescreen sky bounds
  let finalMinX = Infinity;
  let finalMaxX = -Infinity;
  let finalMinY = Infinity;
  let finalMaxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    if (p.x < finalMinX) {
      finalMinX = p.x;
    }
    if (p.x > finalMaxX) {
      finalMaxX = p.x;
    }
    if (p.y < finalMinY) {
      finalMinY = p.y;
    }
    if (p.y > finalMaxY) {
      finalMaxY = p.y;
    }
  }

  const finalCx = (finalMinX + finalMaxX) * 0.5;
  const finalCy = (finalMinY + finalMaxY) * 0.5;
  const halfX = Math.max(1e-5, (finalMaxX - finalMinX) * 0.5);
  const halfY = Math.max(1e-5, (finalMaxY - finalMinY) * 0.5);

  const fitRatioX = targetRangeX / halfX;
  const fitRatioY = targetRangeY / halfY;
  const uniformDownscale = Math.min(1, fitRatioX, fitRatioY);

  // If the resulting sky is under-utilized (e.g. small/medium libraries), gently scale up
  // while keeping independent axis stretch bounded so organic cluster shapes stay natural.
  const canStretchUp = n >= 5 && uniformDownscale >= 1;
  const scaleX = canStretchUp
    ? Math.min(fitRatioX * 0.92, Math.max(1, fitRatioY * 1.35))
    : Math.min(fitRatioX, Math.max(uniformDownscale, fitRatioY * 1.25));
  const scaleY = canStretchUp
    ? Math.min(fitRatioY * 0.92, Math.max(1, fitRatioX * 1.15))
    : Math.min(fitRatioY, Math.max(uniformDownscale, fitRatioX * 0.95));

  return pts.map(p => ({
    x: (p.x - finalCx) * scaleX,
    y: (p.y - finalCy) * scaleY,
  }));
}

/**
 * Detects whether a set of persisted 2D cluster coordinates came from the legacy
 * rigid-island layout vs. a continuous semantic manifold where adjacent clusters touch.
 */
export function isLegacyIslandLayout(
  points: Point2D[],
  clusterIds: number[],
): boolean {
  const n = points.length;
  if (n < 12 || clusterIds.length !== n) {
    return false;
  }

  const uniqueClusters = new Set(clusterIds.filter(c => c >= 0));
  if (uniqueClusters.size < 2) {
    return false;
  }

  const sameDists: number[] = [];
  const crossDists: number[] = [];

  for (let i = 0; i < n; i++) {
    const ci = clusterIds[i];
    if (ci < 0) {
      continue;
    }
    let minSame = Infinity;
    let minCross = Infinity;
    const pi = points[i];

    for (let j = 0; j < n; j++) {
      if (i === j) {
        continue;
      }
      const cj = clusterIds[j];
      if (cj < 0) {
        continue;
      }
      const d = Math.hypot(pi.x - points[j].x, pi.y - points[j].y);
      if (ci === cj) {
        if (d < minSame) {
          minSame = d;
        }
      } else if (d < minCross) {
        minCross = d;
      }
    }

    if (Number.isFinite(minSame)) {
      sameDists.push(minSame);
    }
    if (Number.isFinite(minCross)) {
      crossDists.push(minCross);
    }
  }

  if (sameDists.length === 0 || crossDists.length === 0) {
    return false;
  }

  sameDists.sort((a, b) => a - b);
  crossDists.sort((a, b) => a - b);

  const medianSame = sameDists[Math.floor(sameDists.length * 0.5)] || 1;
  const decileCross = crossDists[Math.floor(crossDists.length * 0.1)] || 0;

  return decileCross > Math.max(9.5, medianSame * 3.1);
}

/**
 * Detects whether persisted constellation coordinates came from the cramped square v1
 * layout ([-86, +86] with tight inter-star spacing) so clients can seamlessly spread
 * them into the 16:10 open starfield continuum in-memory with zero Firestore writes.
 */
export function isCrampedLegacyLayout(
  points: readonly Point2D[],
  layoutVersion?: number,
): boolean {
  if (points.length < 3) {
    return false;
  }
  if (typeof layoutVersion === 'number') {
    return layoutVersion < CONSTELLATION_LAYOUT_VERSION;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) {
      minX = p.x;
    }
    if (p.x > maxX) {
      maxX = p.x;
    }
    if (p.y < minY) {
      minY = p.y;
    }
    if (p.y > maxY) {
      maxY = p.y;
    }
  }

  const spanX = maxX - minX;
  const spanY = Math.max(1e-5, maxY - minY);
  const aspect = spanX / spanY;

  // Legacy square maps lived inside [-86, +86] (spanX <= 172, aspect ~1.0)
  if (spanX < 185 || aspect < 1.2) {
    return true;
  }

  if (points.length >= 8) {
    const sampleStep = Math.max(1, Math.floor(points.length / 120));
    const nearestDists: number[] = [];
    for (let i = 0; i < points.length; i += sampleStep) {
      let minD = Infinity;
      const pi = points[i];
      for (let j = 0; j < points.length; j++) {
        if (i === j) {
          continue;
        }
        const d = Math.hypot(pi.x - points[j].x, pi.y - points[j].y);
        if (d < minD) {
          minD = d;
        }
      }
      if (Number.isFinite(minD)) {
        nearestDists.push(minD);
      }
    }
    nearestDists.sort((a, b) => a - b);
    const medianNearest =
      nearestDists[Math.floor(nearestDists.length * 0.5)] ?? 0;
    if (medianNearest < 4.2) {
      return true;
    }
  }

  return false;
}

/**
 * Computes soft dual-cluster membership for every point so transitional books
 * on the frontier between constellations blend colors and illuminate across boundaries.
 */
export function computeSoftClusterMemberships(
  points: Point2D[],
  clusterIds: number[],
  embeddings?: Array<number[] | undefined>,
): SoftClusterMembership[] {
  const n = points.length;
  if (n === 0) {
    return [];
  }

  const validCids = Array.from(
    new Set(clusterIds.filter(cid => typeof cid === 'number' && cid >= 0)),
  ).sort((a, b) => a - b);

  if (validCids.length < 2) {
    return points.map((_, i) => ({
      primaryClusterId: clusterIds[i] ?? -1,
      secondaryClusterId: -1,
      secondaryWeight: 0,
    }));
  }

  const clusterMembers = new Map<number, number[]>();
  const centroids2D = new Map<number, Point2D>();

  for (const cid of validCids) {
    clusterMembers.set(cid, []);
  }
  for (let i = 0; i < n; i++) {
    const cid = clusterIds[i];
    const members = cid >= 0 ? clusterMembers.get(cid) : undefined;
    if (members) {
      members.push(i);
    }
  }

  for (const [cid, indices] of clusterMembers.entries()) {
    let sx = 0;
    let sy = 0;
    for (const idx of indices) {
      sx += points[idx].x;
      sy += points[idx].y;
    }
    centroids2D.set(cid, {
      x: sx / Math.max(1, indices.length),
      y: sy / Math.max(1, indices.length),
    });
  }

  const firstDim = embeddings?.[0]?.length || 0;
  const validEmbeddings =
    embeddings && embeddings.length === n && firstDim > 0
      ? embeddings.filter(
          (e): e is number[] => Array.isArray(e) && e.length === firstDim,
        )
      : [];

  const unitEmbeddings: Float64Array[] | null =
    validEmbeddings.length === n
      ? validEmbeddings.map(emb => {
          const arr = new Float64Array(firstDim);
          let normSq = 0;
          for (let d = 0; d < firstDim; d++) {
            const v = emb[d];
            arr[d] = v;
            normSq += v * v;
          }
          const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
          for (let d = 0; d < firstDim; d++) {
            arr[d] *= inv;
          }
          return arr;
        })
      : null;

  const embCentroids = new Map<number, Float64Array>();
  if (unitEmbeddings) {
    for (const [cid, indices] of clusterMembers.entries()) {
      const cent = new Float64Array(firstDim);
      for (const idx of indices) {
        const u = unitEmbeddings[idx];
        for (let d = 0; d < firstDim; d++) {
          cent[d] += u[d];
        }
      }
      let normSq = 0;
      for (let d = 0; d < firstDim; d++) {
        normSq += cent[d] * cent[d];
      }
      const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
      for (let d = 0; d < firstDim; d++) {
        cent[d] *= inv;
      }
      embCentroids.set(cid, cent);
    }
  }

  return points.map((pt, i) => {
    const primaryCid = clusterIds[i] ?? -1;
    if (primaryCid < 0) {
      return {
        primaryClusterId: -1,
        secondaryClusterId: -1,
        secondaryWeight: 0,
      };
    }

    let primaryAffinity = 0;
    let bestSecondaryCid = -1;
    let bestSecondaryAffinity = -Infinity;

    for (const cid of validCids) {
      const c2d = centroids2D.get(cid);
      const members = clusterMembers.get(cid);
      if (!c2d || !members) {
        continue;
      }
      const distCentroid = Math.hypot(pt.x - c2d.x, pt.y - c2d.y);

      let d1 = Infinity;
      let d2 = Infinity;
      for (const mIdx of members) {
        if (mIdx === i) {
          continue;
        }
        const d = Math.hypot(pt.x - points[mIdx].x, pt.y - points[mIdx].y);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
      const localDist = Number.isFinite(d2)
        ? (d1 + d2) * 0.5
        : Number.isFinite(d1)
          ? d1
          : distCentroid;

      const effectiveDist = distCentroid * 0.45 + localDist * 0.55;
      const spatialAffinity = 1 / (1 + effectiveDist * 0.032);

      let affinity = spatialAffinity;
      const cent = embCentroids.get(cid);
      if (unitEmbeddings && cent) {
        const u = unitEmbeddings[i];
        let cos = 0;
        for (let d = 0; d < firstDim; d++) {
          cos += u[d] * cent[d];
        }
        const normCos = Math.max(0.05, (cos + 1) * 0.5);
        affinity = normCos * 0.55 + spatialAffinity * 0.45;
      }

      if (cid === primaryCid) {
        primaryAffinity = affinity;
      } else if (affinity > bestSecondaryAffinity) {
        bestSecondaryAffinity = affinity;
        bestSecondaryCid = cid;
      }
    }

    if (bestSecondaryCid < 0 || primaryAffinity <= 1e-6) {
      return {
        primaryClusterId: primaryCid,
        secondaryClusterId: -1,
        secondaryWeight: 0,
      };
    }

    const ratio = bestSecondaryAffinity / primaryAffinity;
    const rawWeight =
      ratio <= 0.7 ? 0 : Math.min(0.5, ((ratio - 0.7) / 0.3) * 0.5);

    return {
      primaryClusterId: primaryCid,
      secondaryClusterId: rawWeight >= 0.08 ? bestSecondaryCid : -1,
      secondaryWeight: Number(rawWeight.toFixed(3)),
    };
  });
}

function crossProduct(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Computes a padded, organic convex hull boundary around a cluster's stars
 * suitable for closed Catmull-Rom spline rendering on an HTML5 Canvas.
 */
export function computePaddedConvexHull(
  clusterPoints: Point2D[],
  padding = 7.5,
): Point2D[] {
  const n = clusterPoints.length;
  if (n === 0) {
    return [];
  }

  if (n === 1) {
    const c = clusterPoints[0];
    return Array.from({length: 8}, (_, i) => {
      const angle = (i / 8) * Math.PI * 2;
      return {
        x: c.x + Math.cos(angle) * padding,
        y: c.y + Math.sin(angle) * padding,
      };
    });
  }

  if (n === 2) {
    const p0 = clusterPoints[0];
    const p1 = clusterPoints[1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    return [
      {x: p0.x - ux * padding, y: p0.y - uy * padding},
      {x: p0.x + nx * padding * 0.9, y: p0.y + ny * padding * 0.9},
      {x: p1.x + nx * padding * 0.9, y: p1.y + ny * padding * 0.9},
      {x: p1.x + ux * padding, y: p1.y + uy * padding},
      {x: p1.x - nx * padding * 0.9, y: p1.y - ny * padding * 0.9},
      {x: p0.x - nx * padding * 0.9, y: p0.y - ny * padding * 0.9},
    ];
  }

  const expanded: Point2D[] = [];
  const supportSides = 6;
  for (const p of clusterPoints) {
    for (let s = 0; s < supportSides; s++) {
      const angle = (s / supportSides) * Math.PI * 2;
      expanded.push({
        x: p.x + Math.cos(angle) * padding,
        y: p.y + Math.sin(angle) * padding,
      });
    }
  }

  const sorted = [...expanded].sort((a, b) =>
    a.x === b.x ? a.y - b.y : a.x - b.x,
  );

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (
      lower.length >= 2 &&
      crossProduct(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    ) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (
      upper.length >= 2 &&
      crossProduct(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    ) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}
