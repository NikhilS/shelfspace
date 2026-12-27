import {isEraNameChronologicallyPlausible} from '../../constants/temporalCatalog';
import {type Book} from '../../types';
import {PROP_KIND_TO_TILE} from './botanicalAtlas';
import {
  classifyEpochFromYearAndLabel,
  LANDSCAPE_BIOME_SIGNATURES,
  rankRegionsForBooks,
  REGION_LABELS,
  resolveEraNarrativeSummary,
  resolveLandscapeBiome,
  selectEraRegionArtwork,
  type HistoricalRegionId,
  type LandscapeBiomeId,
  type LandscapeBiomeSignature,
} from './eraArtCatalog';
import {getBookTimelineYears, type TimelineMode} from './timelineMath';
import {
  type LandscapePropKind,
  type TimelineCluster,
  type ValleyBankArtSlot,
  type ValleyBiomeBlend,
  type ValleyBookSlot,
  type ValleyBounds,
  type ValleyEraNode,
  type ValleyGeometry,
  type ValleyLandscapeProp,
  type ValleyLodWeights,
  type ValleyPoint3D,
  type ValleySpanBridge,
  type ValleySplineSample,
} from './valleyTypes';

const SAMPLES_PER_SEGMENT = 20;
const MAX_EXHIBITION_BOOKS_PER_ERA = 5;
const MAX_BRIDGES_PER_ERA = 2;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) {
    return x < edge0 ? 0 : 1;
  }
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function seededSigned(seed: number): number {
  const n = Math.sin(seed * 91.3458 + 17.13) * 47453.5453;
  return (n - Math.floor(n)) * 2 - 1;
}

function seededUnit(seed: number): number {
  const n = Math.sin(seed * 127.13 + 31.71) * 43758.5453;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * 3-octave deterministic fractional Brownian motion for rolling sculpted hills.
 */
export function fbm2D(x: number, z: number): number {
  let value = 0;
  let amplitude = 0.56;
  let frequency = 1;
  for (let i = 0; i < 3; i++) {
    value += amplitude * valueNoise2D(x * frequency, z * frequency);
    frequency *= 2.07;
    amplitude *= 0.48;
  }
  return value;
}

/**
 * Ridged multifractal noise for steep Alpine highlands and carved granite crests.
 */
function ridgedFbm2D(x: number, z: number): number {
  let value = 0;
  let amplitude = 0.58;
  let frequency = 1;
  for (let i = 0; i < 3; i++) {
    const n = valueNoise2D(x * frequency, z * frequency);
    const ridge = 1 - Math.abs(n * 2 - 1);
    value += amplitude * ridge * ridge;
    frequency *= 2.1;
    amplitude *= 0.46;
  }
  return value;
}

function signatureToBlend(sig: LandscapeBiomeSignature): ValleyBiomeBlend {
  return {
    mesaStep: sig.mesaStep,
    alpineRidge: sig.alpineRidge,
    karstSpire: sig.karstSpire,
    duneWave: sig.duneWave,
    terraceStep: sig.terraceStep,
    deltaFlat: sig.deltaFlat,
    contourDensity: sig.contourDensity,
    fertility: sig.fertility,
    landTintLight: [
      sig.landTintLight[0],
      sig.landTintLight[1],
      sig.landTintLight[2],
    ],
    landTintDark: [
      sig.landTintDark[0],
      sig.landTintDark[1],
      sig.landTintDark[2],
    ],
    lushTintLight: [
      sig.lushTintLight[0],
      sig.lushTintLight[1],
      sig.lushTintLight[2],
    ],
    lushTintDark: [
      sig.lushTintDark[0],
      sig.lushTintDark[1],
      sig.lushTintDark[2],
    ],
    riverDeepLight: [
      sig.riverDeepLight[0],
      sig.riverDeepLight[1],
      sig.riverDeepLight[2],
    ],
    riverMidLight: [
      sig.riverMidLight[0],
      sig.riverMidLight[1],
      sig.riverMidLight[2],
    ],
    riverDeepDark: [
      sig.riverDeepDark[0],
      sig.riverDeepDark[1],
      sig.riverDeepDark[2],
    ],
    riverMidDark: [
      sig.riverMidDark[0],
      sig.riverMidDark[1],
      sig.riverMidDark[2],
    ],
  };
}

function lerpTriple(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function lerpBiomeBlend(
  a: ValleyBiomeBlend,
  b: ValleyBiomeBlend,
  rawT: number,
): ValleyBiomeBlend {
  const t = rawT * rawT * (3 - 2 * rawT);
  return {
    mesaStep: a.mesaStep + (b.mesaStep - a.mesaStep) * t,
    alpineRidge: a.alpineRidge + (b.alpineRidge - a.alpineRidge) * t,
    karstSpire: a.karstSpire + (b.karstSpire - a.karstSpire) * t,
    duneWave: a.duneWave + (b.duneWave - a.duneWave) * t,
    terraceStep: a.terraceStep + (b.terraceStep - a.terraceStep) * t,
    deltaFlat: a.deltaFlat + (b.deltaFlat - a.deltaFlat) * t,
    contourDensity:
      a.contourDensity + (b.contourDensity - a.contourDensity) * t,
    fertility: a.fertility + (b.fertility - a.fertility) * t,
    landTintLight: lerpTriple(a.landTintLight, b.landTintLight, t),
    landTintDark: lerpTriple(a.landTintDark, b.landTintDark, t),
    lushTintLight: lerpTriple(a.lushTintLight, b.lushTintLight, t),
    lushTintDark: lerpTriple(a.lushTintDark, b.lushTintDark, t),
    riverDeepLight: lerpTriple(a.riverDeepLight, b.riverDeepLight, t),
    riverMidLight: lerpTriple(a.riverMidLight, b.riverMidLight, t),
    riverDeepDark: lerpTriple(a.riverDeepDark, b.riverDeepDark, t),
    riverMidDark: lerpTriple(a.riverMidDark, b.riverMidDark, t),
  };
}

const DEFAULT_BIOME_BLEND = signatureToBlend(
  LANDSCAPE_BIOME_SIGNATURES.pastoral_terrace,
);

interface ControlWaypoint {
  x: number;
  z: number;
  riverHalfWidth: number;
  yearEstimate: number;
  density: number;
  biome: ValleyBiomeBlend;
}

function catmullRom(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number,
): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Computes continuous 4-tier semantic LOD weights from camera zoom
 * (0.22 Grand Panorama -> 3.2 Close Inspection).
 */
export function computeValleyLod(zoom: number): ValleyLodWeights {
  const z = clamp(zoom, 0.22, 4.5);

  const coverProgress = smoothstep(1.12, 1.75, z);
  const detailProgress = smoothstep(1.85, 2.55, z);

  const tier: 0 | 1 | 2 | 3 = z < 0.68 ? 0 : z < 1.28 ? 1 : z < 2.0 ? 2 : 3;
  const tierLabel =
    tier === 0
      ? 'Grand Panorama'
      : tier === 1
        ? 'Valley Vista'
        : tier === 2
          ? 'Riverbank'
          : 'Close Inspection';

  return {
    tier,
    tierLabel,
    eraLabelOpacity: 1 - smoothstep(2.6, 3.4, z) * 0.3,
    coverLift: coverProgress,
    coverOpacity: smoothstep(1.05, 1.55, z),
    detailLabelOpacity: detailProgress,
  };
}

/**
 * Finds the spline sample closest to an arbitrary normalized arc progress `s` in [0, 1].
 */
export function sampleSplineAtProgress(
  samples: readonly ValleySplineSample[],
  s: number,
): ValleySplineSample {
  if (samples.length === 0) {
    return {
      s: 0,
      arcLength: 0,
      x: 0,
      z: 0,
      tx: 0,
      tz: 1,
      nx: 1,
      nz: 0,
      riverHalfWidth: 1.5,
      yearEstimate: 0,
      density: 0,
      biome: DEFAULT_BIOME_BLEND,
    };
  }
  if (samples.length === 1) {
    return samples[0];
  }

  const clampedS = clamp(s, 0, 1);
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= clampedS) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1e-6, b.s - a.s);
  const t = clamp((clampedS - a.s) / span, 0, 1);

  const tx = a.tx + (b.tx - a.tx) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const tLen = Math.hypot(tx, tz) || 1;
  const utx = tx / tLen;
  const utz = tz / tLen;

  return {
    s: clampedS,
    arcLength: a.arcLength + (b.arcLength - a.arcLength) * t,
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    tx: utx,
    tz: utz,
    nx: utz,
    nz: -utx,
    riverHalfWidth:
      a.riverHalfWidth + (b.riverHalfWidth - a.riverHalfWidth) * t,
    yearEstimate: a.yearEstimate + (b.yearEstimate - a.yearEstimate) * t,
    density: a.density + (b.density - a.density) * t,
    biome: lerpBiomeBlend(a.biome, b.biome, t),
  };
}

/**
 * Evaluates distance from world `(x, z)` to the vertical river spline.
 */
export function queryNearestSplinePoint(
  x: number,
  z: number,
  samples: readonly ValleySplineSample[],
): {
  dist: number;
  signedSide: number;
  sample: ValleySplineSample;
} {
  let bestIdx = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i < samples.length; i++) {
    const dx = x - samples[i].x;
    const dz = z - samples[i].z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }

  const sample = samples[bestIdx];
  let refinedDist = Math.sqrt(bestDistSq);
  let refinedSample = sample;

  const checkSegment = (idxA: number, idxB: number) => {
    const a = samples[idxA];
    const b = samples[idxB];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 1e-6) {
      return;
    }
    const proj = clamp(((x - a.x) * abx + (z - a.z) * abz) / abLenSq, 0, 1);
    const px = a.x + abx * proj;
    const pz = a.z + abz * proj;
    const d = Math.hypot(x - px, z - pz);
    if (d < refinedDist) {
      refinedDist = d;
      refinedSample = {
        s: a.s + (b.s - a.s) * proj,
        arcLength: a.arcLength + (b.arcLength - a.arcLength) * proj,
        x: px,
        z: pz,
        tx: a.tx + (b.tx - a.tx) * proj,
        tz: a.tz + (b.tz - a.tz) * proj,
        nx: a.nx + (b.nx - a.nx) * proj,
        nz: a.nz + (b.nz - a.nz) * proj,
        riverHalfWidth:
          a.riverHalfWidth + (b.riverHalfWidth - a.riverHalfWidth) * proj,
        yearEstimate: a.yearEstimate + (b.yearEstimate - a.yearEstimate) * proj,
        density: a.density + (b.density - a.density) * proj,
        biome: lerpBiomeBlend(a.biome, b.biome, proj),
      };
    }
  };

  if (bestIdx > 0) {
    checkSegment(bestIdx - 1, bestIdx);
  }
  if (bestIdx < samples.length - 1) {
    checkSegment(bestIdx, bestIdx + 1);
  }

  const dx = x - refinedSample.x;
  const dz = z - refinedSample.z;
  const signedDot = dx * refinedSample.nx + dz * refinedSample.nz;

  return {
    dist: refinedDist,
    signedSide: signedDot >= 0 ? 1 : -1,
    sample: refinedSample,
  };
}

export interface ValleyCoveAnchor {
  x: number;
  z: number;
  radius: number;
}

/**
 * Evaluates sculpted paper valley elevation & biome attributes at world `(x, z)`.
 */
export function sampleValleyHeight(
  x: number,
  z: number,
  samples: readonly ValleySplineSample[],
  coves: readonly ValleyCoveAnchor[],
): {
  height: number;
  riverDist: number;
  timeProgress: number;
  biome: ValleyBiomeBlend;
} {
  if (samples.length === 0) {
    return {
      height: 0,
      riverDist: 10,
      timeProgress: 0,
      biome: DEFAULT_BIOME_BLEND,
    };
  }

  const nearest = queryNearestSplinePoint(x, z, samples);
  const {dist, sample} = nearest;
  const bankWidth = sample.riverHalfWidth;
  const biome = sample.biome;

  const riverMask = smoothstep(bankWidth * 0.78, bankWidth * 1.14, dist);
  const bedDepth = -0.36 * (1 - riverMask);

  const lateralOffset = Math.abs(x - sample.x);
  const bankRise =
    smoothstep(bankWidth * 1.02, bankWidth + 3.8, dist) *
    (0.56 - biome.deltaFlat * 0.28);
  const flankRise = smoothstep(
    bankWidth + 3.0,
    bankWidth + 16.0,
    lateralOffset,
  );
  const farFlankRise = smoothstep(
    bankWidth + 7.5,
    bankWidth + 26.0,
    lateralOffset,
  );

  const macroNoise = fbm2D(x * 0.068 + 9.4, z * 0.062 - 4.8);
  const ridgeNoise = fbm2D(x * 0.145 - 3.1, z * 0.135 + 7.6);
  let sculptedWall = flankRise * (1.15 + macroNoise * 2.35);

  if (biome.mesaStep > 0.01) {
    const rawMesa = flankRise * (1.2 + macroNoise * 3.1);
    const stepFreq = 1.65;
    const mesaBand = Math.floor(rawMesa * stepFreq);
    const mesaFrac = rawMesa * stepFreq - mesaBand;
    const steppedMesa =
      (mesaBand + smoothstep(0.58, 0.88, mesaFrac)) / stepFreq;
    sculptedWall =
      sculptedWall * (1 - biome.mesaStep * 0.72) +
      steppedMesa * (biome.mesaStep * 0.78);
  }
  if (biome.duneWave > 0.01) {
    const dune =
      Math.sin(x * 0.44 + z * 0.22 + macroNoise * 2.1) * 0.24 +
      Math.cos(x * 0.21 - z * 0.34) * 0.16;
    sculptedWall += flankRise * dune * biome.duneWave;
  }

  if (biome.alpineRidge > 0.01) {
    const alpine = ridgedFbm2D(x * 0.085 + 2.3, z * 0.085 - 5.1);
    sculptedWall +=
      (flankRise * 0.65 + farFlankRise * 0.55) *
      alpine *
      3.1 *
      biome.alpineRidge;
  }

  if (biome.karstSpire > 0.01) {
    const cellA = valueNoise2D(x * 0.19 + 4.7, z * 0.19 - 2.9);
    const cellB = valueNoise2D(x * 0.31 - 8.2, z * 0.29 + 6.4);
    const spireA = Math.pow(clamp(cellA * 1.12 - 0.14, 0, 1), 2.5);
    const spireB = Math.pow(clamp(cellB * 1.08 - 0.2, 0, 1), 2.8);
    const karstTower = (spireA * 4.4 + spireB * 2.3) * farFlankRise;
    sculptedWall += karstTower * biome.karstSpire;
  }

  if (biome.terraceStep > 0.01) {
    const terraceRipple = Math.sin(sculptedWall * 4.2) * 0.09;
    sculptedWall += flankRise * terraceRipple * biome.terraceStep;
  }

  if (biome.deltaFlat > 0.01) {
    sculptedWall *= 1 - biome.deltaFlat * 0.56;
  }

  const fineUndulation =
    flankRise * (ridgeNoise - 0.45) * (0.52 - biome.deltaFlat * 0.26);

  let coveFlattening = 1;
  for (let i = 0; i < coves.length; i++) {
    const cove = coves[i];
    const eDist = Math.hypot(x - cove.x, z - cove.z);
    if (eDist < cove.radius) {
      const factor = smoothstep(cove.radius * 0.36, cove.radius, eDist);
      coveFlattening = Math.min(coveFlattening, 0.22 + factor * 0.78);
    }
  }

  const landHeight =
    (bankRise + (sculptedWall + fineUndulation) * coveFlattening) * riverMask;

  return {
    height: bedDepth + landHeight,
    riverDist: dist - bankWidth,
    timeProgress: sample.s,
    biome,
  };
}

/**
 * Selects a historically & ecologically authentic botanical species for the biome,
 * region, and shoreline proximity so scrolling through time moves through varied living groves.
 */
function selectFloraSpecies(
  biomeId: LandscapeBiomeId,
  region: HistoricalRegionId,
  isRiparianEdge: boolean,
  roll: number,
): LandscapePropKind {
  if (isRiparianEdge && roll < 0.46) {
    return 'reed';
  }
  if (region === 'south_asia' && roll < 0.42) {
    return 'palm';
  }
  switch (biomeId) {
    case 'sandstone_mesa':
      if (isRiparianEdge) {
        return roll < 0.72 ? 'palm' : 'reed';
      }
      return roll < 0.65 ? 'palm' : roll < 0.88 ? 'cypress' : 'olive';
    case 'karst_mist':
      return roll < 0.48 ? 'bamboo' : roll < 0.82 ? 'pine' : 'oak';
    case 'alpine_highland':
      return roll < 0.64 ? 'pine' : roll < 0.88 ? 'oak' : 'maple';
    case 'pastoral_terrace':
      return roll < 0.38
        ? 'cypress'
        : roll < 0.72
          ? 'olive'
          : roll < 0.9
            ? 'oak'
            : 'maple';
    case 'granite_fjord':
      return roll < 0.42 ? 'pine' : roll < 0.74 ? 'maple' : 'oak';
    case 'coastal_headland':
      return roll < 0.38 ? 'cypress' : roll < 0.72 ? 'oak' : 'pine';
    case 'verdant_delta':
    default:
      return roll < 0.44 ? 'oak' : roll < 0.72 ? 'olive' : 'maple';
  }
}

/**
 * Curates up to 5 hero books per era for the sweeping riverside exhibition crescent,
 * preferring editions with covers, active/finished reading history, and clear titles.
 */
function selectCuratedExhibitionBooks(
  books: readonly Book[],
  eraMinYear: number,
  eraMaxYear: number,
  mode: TimelineMode,
): Book[] {
  if (books.length <= MAX_EXHIBITION_BOOKS_PER_ERA) {
    return [...books];
  }
  const scored = books.map((book, idx) => {
    let score = 0;
    const years = getBookTimelineYears(book, mode);
    // Prefer books native to this exact era over wide multi-era spanning books on the shelf
    if (years && years.startYear >= eraMinYear && years.endYear <= eraMaxYear) {
      score += 24;
    }
    if (book.coverUrl && book.coverUrl.trim().length > 0) {
      score += 40;
    }
    if (book.readingStatus === 'reading') {
      score += 18;
    } else if (book.readingStatus === 'finished') {
      score += 14;
    } else if (book.readingStatus === 'want_to_read') {
      score += 6;
    }
    score -= idx * 0.05;
    return {book, score};
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, MAX_EXHIBITION_BOOKS_PER_ERA).map(item => item.book);
}

interface ExhibitionSlotPlan {
  localX: number;
  shelfBaselineZ: number;
  tier: 0 | 1;
  scale: number;
  isHero: boolean;
}

/**
 * Generates an art-directed, upright minimalist bookshop shelf gallery for 1..5 curated
 * editions. Every book rests bottom-aligned on a crisp horizontal monoline shelf hairline
 * with zero overlap and exact 2:3 upright proportion on the flat orthographic sheet.
 */
function buildExhibitionShelfPlan(count: number): ExhibitionSlotPlan[] {
  if (count <= 1) {
    return [
      {
        localX: 0,
        shelfBaselineZ: 1.55,
        tier: 0,
        scale: 1.14,
        isHero: true,
      },
    ];
  }
  if (count === 2) {
    return [
      {
        localX: -0.88,
        shelfBaselineZ: 1.55,
        tier: 0,
        scale: 1.06,
        isHero: true,
      },
      {
        localX: 0.88,
        shelfBaselineZ: 1.55,
        tier: 0,
        scale: 0.98,
        isHero: false,
      },
    ];
  }
  if (count === 3) {
    return [
      {
        localX: 0,
        shelfBaselineZ: 1.55,
        tier: 0,
        scale: 1.06,
        isHero: true,
      },
      {
        localX: -1.62,
        shelfBaselineZ: 1.55,
        tier: 0,
        scale: 0.96,
        isHero: false,
      },
      {
        localX: 1.62,
        shelfBaselineZ: 1.55,
        tier: 0,
        scale: 0.96,
        isHero: false,
      },
    ];
  }
  if (count === 4) {
    // Upper shelf begins cleanly below the era title band so labels never overlap books
    return [
      {
        localX: -0.88,
        shelfBaselineZ: 4.35,
        tier: 0,
        scale: 1.04,
        isHero: true,
      },
      {
        localX: 0.88,
        shelfBaselineZ: 4.35,
        tier: 0,
        scale: 0.96,
        isHero: false,
      },
      {
        localX: -0.88,
        shelfBaselineZ: 1.78,
        tier: 1,
        scale: 0.94,
        isHero: false,
      },
      {
        localX: 0.88,
        shelfBaselineZ: 1.78,
        tier: 1,
        scale: 0.94,
        isHero: false,
      },
    ];
  }
  // 5 curated books: composed 2-over-3 shelves positioned below the era title skyline
  return [
    {
      localX: 0,
      shelfBaselineZ: 4.42,
      tier: 0,
      scale: 1.04,
      isHero: true,
    },
    {
      localX: -1.62,
      shelfBaselineZ: 4.42,
      tier: 0,
      scale: 0.95,
      isHero: false,
    },
    {
      localX: 1.62,
      shelfBaselineZ: 4.42,
      tier: 0,
      scale: 0.95,
      isHero: false,
    },
    {
      localX: -0.88,
      shelfBaselineZ: 1.78,
      tier: 1,
      scale: 0.94,
      isHero: false,
    },
    {
      localX: 0.88,
      shelfBaselineZ: 1.78,
      tier: 1,
      scale: 0.94,
      isHero: false,
    },
  ];
}

/**
 * Builds the complete Vertical (North -Z to South +Z) Raw WebGL2 Sculpted Paper Valley
 * with continuously morphing lush regional/epochal biomes, 83-artwork geo-era vignettes,
 * curated amphitheater hardcover book exhibitions, and dense biome botanical groves.
 */
export function buildValleyGeometry(
  clusters: readonly TimelineCluster[],
  mode: TimelineMode = 'setting',
  artSeed = 0,
  preferSubRegionMatch = true,
): ValleyGeometry {
  if (clusters.length === 0) {
    return {
      samples: [],
      eraNodes: [],
      bankArtSlots: [],
      bookSlots: [],
      landscapeProps: [],
      spanBridges: [],
      bounds: {minX: -40, maxX: 40, minZ: -30, maxZ: 30},
      totalArcLength: 0,
      earliestYear: null,
      latestYear: null,
    };
  }

  const maxBooks = Math.max(1, ...clusters.map(c => c.books.length));

  const eraRaw: Array<{
    cluster: TimelineCluster;
    index: number;
    x: number;
    z: number;
    riverHalfWidth: number;
    prominence: number;
    yearMid: number;
    density: number;
    epoch: ReturnType<typeof classifyEpochFromYearAndLabel>;
    region: HistoricalRegionId;
    rankedRegions: readonly HistoricalRegionId[];
    biomeId: LandscapeBiomeId;
    biomeBlend: ValleyBiomeBlend;
  }> = [];

  let cursorZ = 0;
  let driftPhase = 0;

  for (let i = 0; i < clusters.length; i++) {
    const cluster = clusters[i];
    const bookCount = cluster.books.length;
    const density = Math.log2(bookCount + 1) / Math.log2(maxBooks + 1);
    const prominence = clamp(0.35 + density * 0.65, 0.35, 1);
    const yearMid = Math.round((cluster.minYear + cluster.maxYear) * 0.5);

    const epoch = classifyEpochFromYearAndLabel(yearMid, cluster.label);
    const rankedRegions = rankRegionsForBooks(
      cluster.books,
      cluster.label,
      epoch,
    );
    const region = rankedRegions[0];
    const biomeId = resolveLandscapeBiome(epoch, region);
    const biomeBlend = signatureToBlend(LANDSCAPE_BIOME_SIGNATURES[biomeId]);

    if (i > 0) {
      const prev = clusters[i - 1];
      const yearGap = Math.max(1, Math.abs(cluster.minYear - prev.minYear));
      const elasticGap = 0.42 * Math.pow(yearGap, 0.34);
      const densitySpace =
        1.55 * Math.log2(bookCount + 1) +
        0.9 * Math.log2(prev.books.length + 1);
      const stepZ = clamp(12.2 + elasticGap + densitySpace, 12.8, 22.8);
      cursorZ += stepZ;
    }

    const seed = cluster.key * 0.013 + i * 2.37;
    driftPhase += 0.88 + Math.abs(seededSigned(seed)) * 0.52;
    const meanderSign = i % 2 === 0 ? 1 : -1;
    const meanderAmp =
      1.05 + prominence * 0.45 + seededSigned(seed + 4.1) * 0.24;
    const macroSweep = Math.sin(driftPhase * 0.54) * 0.28;
    const x =
      clusters.length === 1
        ? 0.95
        : clamp(meanderSign * meanderAmp + macroSweep, -1.55, 1.55);

    const deltaWidening = biomeId === 'verdant_delta' ? 0.28 : 0;
    const riverHalfWidth = clamp(
      0.95 + Math.log2(bookCount + 1) * 0.28 + deltaWidening,
      0.95,
      2.25,
    );

    eraRaw.push({
      cluster,
      index: i,
      x,
      z: cursorZ,
      riverHalfWidth,
      prominence,
      yearMid,
      density,
      epoch,
      region,
      rankedRegions,
      biomeId,
      biomeBlend,
    });
  }

  const zCenter = (eraRaw[0].z + eraRaw[eraRaw.length - 1].z) * 0.5;
  for (const pt of eraRaw) {
    pt.z -= zCenter;
  }

  const firstEra = eraRaw[0];
  const lastEra = eraRaw[eraRaw.length - 1];

  const controlWaypoints: ControlWaypoint[] = [
    {
      x: clamp(firstEra.x - 2.4, -4.4, 4.4),
      z: firstEra.z - 28,
      riverHalfWidth: Math.max(0.7, firstEra.riverHalfWidth * 0.52),
      yearEstimate: firstEra.yearMid - 120,
      density: 0.08,
      biome: firstEra.biomeBlend,
    },
    {
      x: clamp(firstEra.x - 0.85, -4.0, 4.0),
      z: firstEra.z - 10.5,
      riverHalfWidth: Math.max(0.95, firstEra.riverHalfWidth * 0.8),
      yearEstimate: firstEra.yearMid - 35,
      density: firstEra.density * 0.5,
      biome: firstEra.biomeBlend,
    },
  ];

  const eraControlIndices: number[] = [];

  for (let i = 0; i < eraRaw.length; i++) {
    const era = eraRaw[i];
    eraControlIndices.push(controlWaypoints.length);
    controlWaypoints.push({
      x: era.x,
      z: era.z,
      riverHalfWidth: era.riverHalfWidth,
      yearEstimate: era.yearMid,
      density: era.density,
      biome: era.biomeBlend,
    });

    if (i < eraRaw.length - 1) {
      const next = eraRaw[i + 1];
      const midZ = (era.z + next.z) * 0.5;
      // Graceful organic S-curve swing between eras while keeping era bends cleanly balanced
      const swingDir = i % 2 === 0 ? 1 : -1;
      const midX =
        (era.x + next.x) * 0.5 +
        swingDir *
          (1.55 +
            Math.abs(seededSigned(era.cluster.key * 0.07 + i * 5.1)) * 0.75);
      controlWaypoints.push({
        x: clamp(midX, -3.4, 3.4),
        z: midZ,
        riverHalfWidth: clamp(
          (era.riverHalfWidth + next.riverHalfWidth) * 0.42,
          0.95,
          2.2,
        ),
        yearEstimate: Math.round((era.yearMid + next.yearMid) * 0.5),
        density: (era.density + next.density) * 0.35,
        biome: lerpBiomeBlend(era.biomeBlend, next.biomeBlend, 0.5),
      });
    }
  }

  controlWaypoints.push(
    {
      x: clamp(lastEra.x + 0.9, -4.0, 4.0),
      z: lastEra.z + 11.0,
      riverHalfWidth: clamp(lastEra.riverHalfWidth * 1.15, 1.35, 3.3),
      yearEstimate: lastEra.yearMid + 20,
      density: lastEra.density * 0.6,
      biome: lastEra.biomeBlend,
    },
    {
      x: clamp(lastEra.x + 2.5, -4.4, 4.4),
      z: lastEra.z + 29.0,
      riverHalfWidth: clamp(lastEra.riverHalfWidth * 1.55, 1.8, 4.4),
      yearEstimate: lastEra.yearMid + 50,
      density: 0.2,
      biome: lastEra.biomeBlend,
    },
  );

  const rawSamples: Array<{
    x: number;
    z: number;
    riverHalfWidth: number;
    yearEstimate: number;
    density: number;
    biome: ValleyBiomeBlend;
    waypointIdx: number | null;
  }> = [];

  const nWp = controlWaypoints.length;
  for (let i = 0; i < nWp - 1; i++) {
    const p0 = controlWaypoints[Math.max(0, i - 1)];
    const p1 = controlWaypoints[i];
    const p2 = controlWaypoints[i + 1];
    const p3 = controlWaypoints[Math.min(nWp - 1, i + 2)];

    const steps = i === nWp - 2 ? SAMPLES_PER_SEGMENT + 1 : SAMPLES_PER_SEGMENT;
    for (let step = 0; step < steps; step++) {
      const t = step / SAMPLES_PER_SEGMENT;
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      const baseHalfW =
        p1.riverHalfWidth + (p2.riverHalfWidth - p1.riverHalfWidth) * t;
      const bankRipple =
        1 + Math.sin((i + t) * 2.7) * 0.08 + Math.cos((i + t) * 5.3) * 0.04;
      const yearEstimate =
        p1.yearEstimate + (p2.yearEstimate - p1.yearEstimate) * t;
      const density = p1.density + (p2.density - p1.density) * t;

      rawSamples.push({
        x,
        z,
        riverHalfWidth: Math.max(0.7, baseHalfW * bankRipple),
        yearEstimate,
        density,
        biome: lerpBiomeBlend(p1.biome, p2.biome, t),
        waypointIdx:
          step === 0 ? i : step === SAMPLES_PER_SEGMENT ? i + 1 : null,
      });
    }
  }

  const arcLengths: number[] = [0];
  let totalArcLength = 0;
  for (let i = 1; i < rawSamples.length; i++) {
    const dx = rawSamples[i].x - rawSamples[i - 1].x;
    const dz = rawSamples[i].z - rawSamples[i - 1].z;
    totalArcLength += Math.hypot(dx, dz);
    arcLengths.push(totalArcLength);
  }
  const safeTotalArc = Math.max(1e-6, totalArcLength);

  const samples: ValleySplineSample[] = rawSamples.map((pt, idx) => {
    const prev = rawSamples[Math.max(0, idx - 1)];
    const next = rawSamples[Math.min(rawSamples.length - 1, idx + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    const nx = tz;
    const nz = -tx;

    return {
      s: arcLengths[idx] / safeTotalArc,
      arcLength: arcLengths[idx],
      x: pt.x,
      z: pt.z,
      tx,
      tz,
      nx,
      nz,
      riverHalfWidth: pt.riverHalfWidth,
      yearEstimate: pt.yearEstimate,
      density: pt.density,
      biome: pt.biome,
    };
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of samples) {
    if (s.x < minX) {
      minX = s.x;
    }
    if (s.x > maxX) {
      maxX = s.x;
    }
    if (s.z < minZ) {
      minZ = s.z;
    }
    if (s.z > maxZ) {
      maxZ = s.z;
    }
  }
  const bounds: ValleyBounds = {
    minX: minX - 68,
    maxX: maxX + 68,
    minZ: minZ - 56,
    maxZ: maxZ + 56,
  };

  const eraSampleMap = eraRaw.map((era, i) => {
    const targetWpIdx = eraControlIndices[i];
    const sampleIdx = rawSamples.findIndex(r => r.waypointIdx === targetWpIdx);
    const sp =
      samples[sampleIdx >= 0 ? sampleIdx : Math.floor(samples.length / 2)];
    // Place books on the spacious center-facing inner bank & minimalist era art opposite
    const bookSide: -1 | 1 = era.x >= 0 ? -1 : 1;
    const artSide: -1 | 1 = bookSide === 1 ? -1 : 1;
    const artRadial = sp.riverHalfWidth + 3.6;
    const artX = clamp(sp.x + artSide * artRadial, -7.2, 7.2);
    const artZ = sp.z + 0.15;
    const bookRadial = sp.riverHalfWidth + 3.1;
    const bookCenterX = clamp(sp.x + bookSide * bookRadial, -6.2, 6.2);
    const bookCenterZ = sp.z + 0.1;
    return {era, sp, artSide, bookSide, artX, artZ, bookCenterX, bookCenterZ};
  });

  const coves: ValleyCoveAnchor[] = [];
  for (const item of eraSampleMap) {
    coves.push({
      x: item.sp.x,
      z: item.sp.z,
      radius: 5.6 + item.era.prominence * 1.4,
    });
    coves.push({
      x: item.artX,
      z: item.artZ,
      radius: 5.9,
    });
    coves.push({
      x: item.bookCenterX,
      z: item.bookCenterZ,
      radius: 4.8,
    });
  }

  const eraNodes: ValleyEraNode[] = [];
  const bankArtSlots: ValleyBankArtSlot[] = [];
  const allBookSlots: ValleyBookSlot[] = [];
  // Track every used artwork key globally across the entire timeline so eras never duplicate art
  const usedArtKeys = new Set<string>();
  let previousArtKey: string | null = null;

  for (let i = 0; i < eraSampleMap.length; i++) {
    const {era, sp, artSide, bookSide, artX, artZ, bookCenterX, bookCenterZ} =
      eraSampleMap[i];
    const contextParts: string[] = [era.cluster.label];
    for (const book of era.cluster.books) {
      contextParts.push(book.title);
      const startY = book.temporalMetadata?.startYear;
      const endY = book.temporalMetadata?.endYear ?? startY;
      const rawEra = book.temporalMetadata?.eraName;
      const eraPlausible =
        typeof startY !== 'number' ||
        !rawEra ||
        isEraNameChronologicallyPlausible(rawEra, startY, endY ?? startY);
      if (eraPlausible) {
        if (rawEra) {
          contextParts.push(rawEra);
        }
        if (book.temporalMetadata?.rationale) {
          contextParts.push(book.temporalMetadata.rationale);
        }
      }
      if (book.geoMetadata?.countries) {
        for (const country of book.geoMetadata.countries) {
          contextParts.push(country.name);
          for (const sub of country.sublocations) {
            contextParts.push(sub.name);
          }
        }
      }
    }

    const artVariant = selectEraRegionArtwork(
      era.epoch,
      era.region,
      i,
      era.cluster.key,
      artSeed,
      usedArtKeys,
      contextParts.join(' '),
      preferSubRegionMatch,
      previousArtKey,
      era.yearMid,
      era.rankedRegions,
    );
    usedArtKeys.add(artVariant.key);
    previousArtKey = artVariant.key;

    const narrativeSummary = resolveEraNarrativeSummary(
      era.cluster.label,
      artVariant.atmosphere,
    );

    const artTerrain = sampleValleyHeight(artX, artZ, samples, coves);
    const bankArt: ValleyBankArtSlot = {
      id: `bank-art-${era.cluster.key}`,
      clusterKey: era.cluster.key,
      eraIndex: i,
      eraS: sp.s,
      artKey: artVariant.key,
      imageUrl: artVariant.imageUrl,
      caption: artVariant.caption,
      atmosphere: artVariant.atmosphere,
      epoch: era.epoch,
      region: artVariant.region,
      regionLabel: REGION_LABELS[artVariant.region],
      x: artX,
      yBase: Math.max(0.18, artTerrain.height),
      z: artZ,
      width: 6.4,
      height: 4.27,
      bankSide: artSide,
      yaw: 0,
    };
    bankArtSlots.push(bankArt);

    const curatedBooks = selectCuratedExhibitionBooks(
      era.cluster.books,
      era.cluster.minYear,
      era.cluster.maxYear,
      mode,
    );
    const shelfPlan = buildExhibitionShelfPlan(curatedBooks.length);
    const eraBookSlots: ValleyBookSlot[] = [];

    for (let bIdx = 0; bIdx < curatedBooks.length; bIdx++) {
      const book = curatedBooks[bIdx];
      const plan = shelfPlan[bIdx];
      const bookH = 2.16 * plan.scale;
      const bx = bookCenterX + plan.localX;
      // Align every book bottom cleanly to its horizontal monoline shelf baseline
      const bz = bookCenterZ + plan.shelfBaselineZ - bookH * 0.5;

      const terrainInfo = sampleValleyHeight(bx, bz, samples, coves);
      const yBase = Math.max(0.18, terrainInfo.height);
      const yaw = 0;

      const years = getBookTimelineYears(book, mode);
      const startYear = years?.startYear ?? era.cluster.key;
      const endYear = years?.endYear ?? startYear;

      const slot: ValleyBookSlot = {
        id: `${era.cluster.key}-${book.id}`,
        book,
        clusterKey: era.cluster.key,
        eraIndex: i,
        eraS: sp.s,
        bookIndex: bIdx,
        tier: plan.tier,
        isHero: plan.isHero,
        scale: plan.scale,
        x: bx,
        yBase,
        z: bz,
        yaw,
        bankSide: bookSide,
        startYear,
        endYear,
      };
      eraBookSlots.push(slot);
      allBookSlots.push(slot);
    }

    let finishedCount = 0;
    let readingCount = 0;
    for (const book of era.cluster.books) {
      if (book.readingStatus === 'finished') {
        finishedCount += 1;
      } else if (book.readingStatus === 'reading') {
        readingCount += 1;
      }
    }

    const eraGround = sampleValleyHeight(sp.x, sp.z, samples, coves);
    eraNodes.push({
      cluster: era.cluster,
      index: i,
      s: sp.s,
      x: sp.x,
      z: sp.z,
      yBase: Math.max(0.06, eraGround.height),
      tx: sp.tx,
      tz: sp.tz,
      nx: sp.nx,
      nz: sp.nz,
      riverHalfWidth: sp.riverHalfWidth,
      bankSide: bookSide,
      artSide,
      prominence: era.prominence,
      yearMid: era.yearMid,
      epoch: era.epoch,
      region: era.region,
      biomeId: era.biomeId,
      biomeLabel: LANDSCAPE_BIOME_SIGNATURES[era.biomeId].label,
      narrativeSummary,
      bankArt,
      bookSlots: eraBookSlots,
      hiddenBookCount: Math.max(
        0,
        era.cluster.books.length - curatedBooks.length,
      ),
      finishedCount,
      readingCount,
    });
  }

  // Scatter sparse, tasteful minimalist monoline botanical marginalia along outer flanks & reeds
  const landscapeProps: ValleyLandscapeProp[] = [];
  const artClearanceZones = bankArtSlots.map(a => ({
    x: a.x,
    z: a.z,
    r: 4.8,
  }));
  const bookClearanceZones = allBookSlots.map(b => ({
    x: b.x,
    z: b.z,
    r: 2.35,
  }));

  const isInsideClearZone = (px: number, pz: number): boolean => {
    for (const z of artClearanceZones) {
      if (Math.hypot(px - z.x, pz - z.z) < z.r) {
        return true;
      }
    }
    for (const z of bookClearanceZones) {
      if (Math.hypot(px - z.x, pz - z.z) < z.r) {
        return true;
      }
    }
    return false;
  };

  for (let i = 0; i < eraNodes.length; i++) {
    const node = eraNodes[i];
    // 14 curated minimal line-art marginalia anchors per era (~22-28 marks on spacious outer flanks)
    const grovesPerEra = 14;
    for (let g = 0; g < grovesPerEra; g++) {
      const seed = (i + 1) * 131.7 + g * 31.3;
      const side: -1 | 1 = g % 2 === 0 ? -1 : 1;
      const isRiparian = g < 3;
      const isMidBank = g >= 3 && g < 8;
      const zCenterGrove = node.z + (seededUnit(seed + 1.1) - 0.5) * 16.5;

      let radial: number;
      if (isRiparian) {
        radial = node.riverHalfWidth + 0.55 + seededUnit(seed + 2.3) * 1.1;
      } else if (isMidBank) {
        radial = node.riverHalfWidth + 8.4 + seededUnit(seed + 2.7) * 5.6;
      } else {
        radial = node.riverHalfWidth + 13.5 + seededUnit(seed + 3.1) * 11.5;
      }

      const gx = node.x + side * radial + seededSigned(seed + 4.3) * 1.1;
      const gz = zCenterGrove;
      const membersInGrove = isRiparian ? 1 : 2;

      for (let m = 0; m < membersInGrove; m++) {
        const mSeed = seed + m * 17.9;
        const offsetX =
          m === 0 ? 0 : seededSigned(mSeed + 0.7) * (isRiparian ? 0.9 : 2.1);
        const offsetZ =
          m === 0 ? 0 : seededSigned(mSeed + 1.9) * (isRiparian ? 1.1 : 1.9);
        const px = gx + offsetX;
        const pz = gz + offsetZ;

        if (isInsideClearZone(px, pz)) {
          continue;
        }

        const sampled = sampleValleyHeight(px, pz, samples, coves);
        const minRiverClear = isRiparian ? 0.35 : 2.2;
        if (sampled.riverDist < minRiverClear || sampled.height < 0.08) {
          continue;
        }

        const kind = selectFloraSpecies(
          node.biomeId,
          node.region,
          isRiparian,
          seededUnit(mSeed + 6.9),
        );

        let sizeBase: number;
        if (kind === 'reed') {
          sizeBase = 0.85 + seededUnit(mSeed + 8.3) * 0.35;
        } else if (kind === 'cypress' || kind === 'bamboo' || kind === 'palm') {
          sizeBase = 1.4 + seededUnit(mSeed + 8.3) * 0.65;
        } else {
          sizeBase = 1.35 + seededUnit(mSeed + 8.3) * 0.65;
        }
        if (m > 0) {
          sizeBase *= 0.78 + seededUnit(mSeed + 9.1) * 0.18;
        }

        const scaleX = kind === 'cypress' ? sizeBase * 0.82 : sizeBase;
        const scaleY =
          kind === 'reed'
            ? sizeBase * 0.82
            : kind === 'cypress' || kind === 'bamboo'
              ? sizeBase * 1.16
              : sizeBase;

        landscapeProps.push({
          kind,
          tileIndex: PROP_KIND_TO_TILE[kind],
          x: px,
          y: sampled.height - 0.08,
          z: pz,
          scaleX,
          scaleY,
          scaleZ: scaleX,
          yaw: 0,
          tintShift: seededUnit(mSeed + 13.7),
          swayPhase: 0,
          biomeId: node.biomeId,
        });
      }
    }
  }

  // Sort North-to-South (ascending Z) once so translucent watercolor flora draws back-to-front
  landscapeProps.sort((a, b) => a.z - b.z);

  const spanBridges: ValleySpanBridge[] = [];
  const seenBridgeBookIds = new Set<string>();
  for (let i = 0; i < eraNodes.length; i++) {
    const node = eraNodes[i];
    let addedForEra = 0;

    for (const book of node.cluster.spanningBooks) {
      if (addedForEra >= MAX_BRIDGES_PER_ERA) {
        break;
      }
      if (seenBridgeBookIds.has(book.id)) {
        continue;
      }
      const sYear = book.temporalMetadata?.startYear ?? node.cluster.minYear;
      const eYear = book.temporalMetadata?.endYear ?? sYear;
      const durationYears = Math.max(15, eYear - sYear);

      let targetEraIdx = i;
      for (let j = i + 1; j < eraNodes.length; j++) {
        if (eraNodes[j].cluster.minYear <= eYear) {
          targetEraIdx = j;
        }
      }

      seenBridgeBookIds.add(book.id);
      addedForEra += 1;

      const startX = node.x;
      const startZ = node.z;
      const startY = 0.25;
      const endX = targetEraIdx > i ? eraNodes[targetEraIdx].x : node.x;
      const endZ = targetEraIdx > i ? eraNodes[targetEraIdx].z : node.z + 6;
      const spanDist = Math.hypot(endX - startX, endZ - startZ);
      const apexHeight = clamp(
        1.55 + spanDist * 0.11 + Math.min(0.95, durationYears / 90),
        1.55,
        4.3,
      );

      const points: ValleyPoint3D[] = [
        {x: startX, y: startY, z: startZ},
        {
          x: (startX + endX) * 0.5,
          y: apexHeight,
          z: (startZ + endZ) * 0.5,
        },
        {x: endX, y: startY, z: endZ},
      ];

      spanBridges.push({
        id: `bridge-${node.cluster.key}-${book.id}`,
        book,
        bookTitle: book.title,
        author: book.author,
        fromClusterKey: node.cluster.key,
        toClusterKey: eraNodes[targetEraIdx].cluster.key,
        fromEraIndex: i,
        toEraIndex: targetEraIdx,
        startYear: sYear,
        endYear: eYear,
        durationYears,
        apexHeight,
        points,
      });
    }
  }

  return {
    samples,
    eraNodes,
    bankArtSlots,
    bookSlots: allBookSlots,
    landscapeProps,
    spanBridges,
    bounds,
    totalArcLength,
    earliestYear: eraRaw[0].cluster.minYear,
    latestYear: eraRaw[eraRaw.length - 1].cluster.maxYear,
  };
}
