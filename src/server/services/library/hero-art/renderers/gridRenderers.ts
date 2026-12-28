import sharp from 'sharp';
import {createSeededRng} from '../../../../../lib/clustering';
import type {CoverAsset} from '../coverAssets';
import type {RawRgbImage, RenditionSpec} from '../renditions';
import {sharpToRawRgb} from '../renditions';
import {
  buildGrainOverlay,
  clampNumber,
  type CompositeOverlay,
  createSolidCanvas,
  fitCoverRgb,
  perceivedCoverLightness,
  toRawOverlay,
} from './primitives';

const BLEED_FRACTION_Y = 0.28;
const BLEED_FRACTION_X = 0.35;
const COVER_TILE_ASPECT = 2 / 3;

export interface CoverGridCell {
  x: number;
  y: number;
  width: number;
  height: number;
  span: 1 | 2;
  col: number;
  row: number;
}

export interface CoverGridPlan {
  cells: CoverGridCell[];
  rows: number;
  cols: number;
  tileWidth: number;
  tileHeight: number;
}

export interface CoverGridPlanOptions {
  maxRows: number;
  minRows?: number;
  anchors: number;
  columnMajor?: boolean;
}

interface RowGeometry {
  tileWidth: number;
  tileHeight: number;
  cols: number;
  x0: number;
  y0: number;
}

function computeRowGeometry(spec: RenditionSpec, rows: number): RowGeometry {
  const tileHeight = spec.height / (rows - 2 * BLEED_FRACTION_Y);
  const tileWidth = tileHeight * COVER_TILE_ASPECT;
  const cols = Math.ceil(
    (spec.width + 2 * BLEED_FRACTION_X * tileWidth) / tileWidth,
  );
  const x0 = -(cols * tileWidth - spec.width) / 2;
  const y0 = -BLEED_FRACTION_Y * tileHeight;
  return {tileWidth, tileHeight, cols, x0, y0};
}

/**
 * Plans a full-bleed 2:3 cover grid whose outer tiles bleed cleanly past all 4
 * viewport edges, reserving 2×2 anchor slots on rule-of-thirds columns when desired.
 */
export function planFullBleedCoverGrid(
  spec: RenditionSpec,
  coverCount: number,
  options: CoverGridPlanOptions,
): CoverGridPlan {
  const minRows = options.minRows ?? 2;
  let rows = options.maxRows;
  while (rows > minRows) {
    const geom = computeRowGeometry(spec, rows);
    const anchors = rows >= 3 ? options.anchors : 0;
    const cellsRequired = rows * geom.cols - anchors * 3;
    if (cellsRequired <= coverCount) {
      break;
    }
    rows--;
  }

  const {tileWidth, tileHeight, cols, x0, y0} = computeRowGeometry(spec, rows);
  const anchorBudget = rows >= 3 ? options.anchors : 0;
  const occupied: boolean[][] = Array.from({length: rows}, () =>
    Array.from({length: cols}, () => false),
  );

  const anchorCells: CoverGridCell[] = [];
  const anchorColumnFractions =
    anchorBudget <= 1
      ? [0.5]
      : anchorBudget === 2
        ? [0.27, 0.73]
        : [0.17, 0.5, 0.83];

  anchorColumnFractions.slice(0, anchorBudget).forEach((fraction, idx) => {
    if (cols < 2 || rows < 2) {
      return;
    }
    const col = clampNumber(Math.round(fraction * cols - 1), 0, cols - 2);
    const baseRow = Math.floor((rows - 2) / 2);
    const row = clampNumber(baseRow + (idx % 2 === 1 ? 1 : 0), 0, rows - 2);
    if (
      occupied[row][col] ||
      occupied[row][col + 1] ||
      occupied[row + 1][col] ||
      occupied[row + 1][col + 1]
    ) {
      return;
    }
    occupied[row][col] = true;
    occupied[row][col + 1] = true;
    occupied[row + 1][col] = true;
    occupied[row + 1][col + 1] = true;
    anchorCells.push({
      x: x0 + col * tileWidth,
      y: y0 + row * tileHeight,
      width: tileWidth * 2,
      height: tileHeight * 2,
      span: 2,
      col,
      row,
    });
  });

  const standardCells: CoverGridCell[] = [];
  function pushIfFree(row: number, col: number): void {
    if (!occupied[row][col]) {
      standardCells.push({
        x: x0 + col * tileWidth,
        y: y0 + row * tileHeight,
        width: tileWidth,
        height: tileHeight,
        span: 1,
        col,
        row,
      });
    }
  }

  if (options.columnMajor) {
    for (let col = 0; col < cols; col++) {
      for (let row = 0; row < rows; row++) {
        pushIfFree(row, col);
      }
    }
  } else {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        pushIfFree(row, col);
      }
    }
  }

  return {
    cells: [...anchorCells, ...standardCells],
    rows,
    cols,
    tileWidth,
    tileHeight,
  };
}

export interface GridTilePlacement {
  cell: CoverGridCell;
  asset: CoverAsset;
}

export function assignCoversToGrid(
  plan: CoverGridPlan,
  covers: readonly CoverAsset[],
): GridTilePlacement[] {
  if (covers.length === 0) {
    return [];
  }
  const anchorCells = plan.cells.filter(c => c.span === 2);
  const standardCells = plan.cells.filter(c => c.span === 1);

  const rankedByPixels = covers
    .map((asset, index) => ({asset, index}))
    .sort(
      (a, b) => b.asset.width * b.asset.height - a.asset.width * a.asset.height,
    );

  const usedAnchorIndices = new Set<number>();
  const placements: GridTilePlacement[] = [];
  anchorCells.forEach((cell, idx) => {
    const chosen = rankedByPixels[idx % rankedByPixels.length];
    usedAnchorIndices.add(chosen.index);
    placements.push({cell, asset: chosen.asset});
  });

  const remaining = covers.filter((_, idx) => !usedAnchorIndices.has(idx));
  const pool = remaining.length > 0 ? remaining : covers.slice();

  const neighborMap = new Map<string, CoverAsset>();
  const coordKey = (col: number, row: number): string => `${col}:${row}`;
  let cursor = 0;

  for (const cell of standardCells) {
    let pick = pool[cursor % pool.length];
    if (cursor >= pool.length) {
      for (let offset = 0; offset < pool.length; offset++) {
        const candidate = pool[(cursor + offset) % pool.length];
        const adjacent = [
          neighborMap.get(coordKey(cell.col - 1, cell.row)),
          neighborMap.get(coordKey(cell.col, cell.row - 1)),
          neighborMap.get(coordKey(cell.col - 1, cell.row - 1)),
          neighborMap.get(coordKey(cell.col + 1, cell.row - 1)),
        ];
        if (!adjacent.includes(candidate)) {
          pick = candidate;
          break;
        }
      }
    }
    neighborMap.set(coordKey(cell.col, cell.row), pick);
    placements.push({cell, asset: pick});
    cursor++;
  }

  return placements;
}

export interface CompositeGridOptions {
  backgroundHex: string;
  gutterPx: number;
  grainAmount?: number;
  transformTile?: (
    tile: RawRgbImage,
    cell: CoverGridCell,
    placementIndex: number,
  ) => Buffer;
}

export async function compositeCoverGrid(
  spec: RenditionSpec,
  placements: readonly GridTilePlacement[],
  options: CompositeGridOptions,
): Promise<RawRgbImage> {
  const halfGutter = options.gutterPx / 2;
  const overlays: CompositeOverlay[] = await Promise.all(
    placements.map(async ({cell, asset}, index) => {
      const left = Math.round(cell.x + halfGutter);
      const top = Math.round(cell.y + halfGutter);
      const right = Math.round(cell.x + cell.width - halfGutter);
      const bottom = Math.round(cell.y + cell.height - halfGutter);
      const fitted = await fitCoverRgb(asset, right - left, bottom - top);
      const transformed = options.transformTile
        ? {
            ...fitted,
            data: options.transformTile(fitted, cell, index),
          }
        : fitted;
      return toRawOverlay(transformed, left, top);
    }),
  );

  if (options.grainAmount && options.grainAmount > 0) {
    overlays.push(await buildGrainOverlay(options.grainAmount));
  }

  const pngBuffer = await createSolidCanvas(
    spec.width,
    spec.height,
    options.backgroundHex,
  )
    .composite(overlays)
    .png({compressionLevel: 0})
    .toBuffer();

  return sharpToRawRgb(sharp(pngBuffer));
}

const GRID_MAX_ROWS: Record<RenditionSpec['key'], number> = {
  panorama: 3,
  standard: 4,
  compact: 4,
};

const GRID_ANCHOR_COUNTS: Record<RenditionSpec['key'], number> = {
  panorama: 3,
  standard: 2,
  compact: 1,
};

// 1. Cover Mosaic

export async function renderCoverMosaic(
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
): Promise<RawRgbImage> {
  const plan = planFullBleedCoverGrid(spec, covers.length, {
    maxRows: GRID_MAX_ROWS[spec.key],
    anchors: GRID_ANCHOR_COUNTS[spec.key],
  });
  const placements = assignCoversToGrid(plan, covers);
  return compositeCoverGrid(spec, placements, {
    backgroundHex: '#141210',
    gutterPx: Math.max(2, Math.round(spec.height * 0.0035)),
    grainAmount: 0.03,
  });
}

// 2. Spectrum

export const SPECTRUM_NEUTRAL_SATURATION_THRESHOLD = 0.2;
export const SPECTRUM_HUE_ORIGIN_DEGREES = 340;
export const SPECTRUM_MAX_NEUTRAL_FRACTION = 0.15;

export function isNeutralSpectrumCover(asset: CoverAsset): boolean {
  return (
    asset.keyHsl.s < SPECTRUM_NEUTRAL_SATURATION_THRESHOLD ||
    asset.keyHsl.l < 0.1 ||
    asset.keyHsl.l > 0.92
  );
}

export function computeSpectrumHuePosition(asset: CoverAsset): number {
  return (asset.keyHsl.h - SPECTRUM_HUE_ORIGIN_DEGREES + 360) % 360;
}

export function sortCoversBySpectrum(
  covers: readonly CoverAsset[],
): CoverAsset[] {
  const chromatic = covers
    .filter(item => !isNeutralSpectrumCover(item))
    .sort(
      (a, b) => computeSpectrumHuePosition(a) - computeSpectrumHuePosition(b),
    );
  const neutrals = covers
    .filter(isNeutralSpectrumCover)
    .sort((a, b) => perceivedCoverLightness(b) - perceivedCoverLightness(a));
  return [...chromatic, ...neutrals];
}

/**
 * Selects up to `targetCount` covers distributed across 12 hue wheel bins
 * (most saturated first per bin), capping achromatic covers so the rainbow stays vivid.
 */
export function selectHueDiverseCovers<Item extends {asset: CoverAsset}>(
  items: readonly Item[],
  targetCount: number,
): Item[] {
  const hueBins = new Map<number, Item[]>();
  const neutralItems: Item[] = [];

  for (const item of items) {
    if (isNeutralSpectrumCover(item.asset)) {
      neutralItems.push(item);
      continue;
    }
    const binIndex = Math.floor(computeSpectrumHuePosition(item.asset) / 30);
    const bucket = hueBins.get(binIndex) ?? [];
    bucket.push(item);
    hueBins.set(binIndex, bucket);
  }

  const orderedBins = Array.from(hueBins.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, list]) =>
      list.slice().sort((a, b) => b.asset.keyHsl.s - a.asset.keyHsl.s),
    );

  const limit = Math.min(targetCount, items.length);
  const neutralCap = Math.floor(limit * SPECTRUM_MAX_NEUTRAL_FRACTION);
  const chromaticTarget = Math.max(0, limit - neutralCap);

  const chosen: Item[] = [];
  const maxDepth = Math.max(0, ...orderedBins.map(bin => bin.length));
  for (
    let depth = 0;
    depth < maxDepth && chosen.length < chromaticTarget;
    depth++
  ) {
    for (const bin of orderedBins) {
      if (depth < bin.length && chosen.length < chromaticTarget) {
        chosen.push(bin[depth]);
      }
    }
  }

  // Fill remaining slots with neutrals up to budget, then any extra chromatic covers
  for (const neutral of neutralItems) {
    if (
      chosen.length >= limit ||
      chosen.length - chromaticTarget >= neutralCap
    ) {
      break;
    }
    chosen.push(neutral);
  }

  if (chosen.length < limit) {
    const chosenSet = new Set(chosen);
    for (const bin of orderedBins) {
      for (const entry of bin) {
        if (chosen.length >= limit) {
          break;
        }
        if (!chosenSet.has(entry)) {
          chosenSet.add(entry);
          chosen.push(entry);
        }
      }
    }
    for (const neutral of neutralItems) {
      if (chosen.length >= limit) {
        break;
      }
      if (!chosenSet.has(neutral)) {
        chosenSet.add(neutral);
        chosen.push(neutral);
      }
    }
  }

  return chosen;
}

export async function renderSpectrum(
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
): Promise<RawRgbImage> {
  const ordered = sortCoversBySpectrum(covers);
  const plan = planFullBleedCoverGrid(spec, ordered.length, {
    maxRows: GRID_MAX_ROWS[spec.key] + 1,
    anchors: 0,
    columnMajor: true,
  });
  const placements = assignCoversToGrid(plan, ordered);
  return compositeCoverGrid(spec, placements, {
    backgroundHex: '#100e0c',
    gutterPx: Math.max(2, Math.round(spec.height * 0.0028)),
    grainAmount: 0.025,
  });
}

// 3. Duotone Press

export interface DuotoneInkPair {
  name: string;
  shadow: [number, number, number];
  highlight: [number, number, number];
}

export const DUOTONE_BRAND_INKS: readonly DuotoneInkPair[] = [
  {
    name: 'ink-ember',
    shadow: [28, 25, 23],
    highlight: [234, 88, 12],
  },
  {
    name: 'terracotta-paper',
    shadow: [124, 45, 18],
    highlight: [250, 247, 242],
  },
  {
    name: 'forest-mint',
    shadow: [6, 44, 34],
    highlight: [110, 231, 183],
  },
];

const DUOTONE_INK_WEIGHTS = [0.5, 0.38, 0.12] as const;

export function applyDuotoneToneMap(rgb: Buffer, ink: DuotoneInkPair): Buffer {
  const pixelCount = Math.floor(rgb.length / 3);
  const luminances = new Float32Array(pixelCount);
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < pixelCount; i++) {
    const lum =
      0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
    luminances[i] = lum;
    if (lum < minLum) {
      minLum = lum;
    }
    if (lum > maxLum) {
      maxLum = lum;
    }
  }

  const span = Math.max(24, maxLum - minLum);
  const output = Buffer.allocUnsafe(rgb.length);
  const [sr, sg, sb] = ink.shadow;
  const [hr, hg, hb] = ink.highlight;

  for (let i = 0; i < pixelCount; i++) {
    const norm = clampNumber((luminances[i] - minLum) / span, 0, 1);
    const curved = norm * norm * (3 - 2 * norm) * 0.7 + norm * 0.3;
    output[i * 3] = Math.round(sr + (hr - sr) * curved);
    output[i * 3 + 1] = Math.round(sg + (hg - sg) * curved);
    output[i * 3 + 2] = Math.round(sb + (hb - sb) * curved);
  }

  return output;
}

export async function renderDuotonePress(
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
  seed: number,
): Promise<RawRgbImage> {
  const plan = planFullBleedCoverGrid(spec, covers.length, {
    maxRows: GRID_MAX_ROWS[spec.key],
    anchors: GRID_ANCHOR_COUNTS[spec.key],
  });
  const placements = assignCoversToGrid(plan, covers);
  const rng = createSeededRng((seed ^ 0x5bd1e995) >>> 0);

  const assignedInks: DuotoneInkPair[] = placements.map(({cell}) => {
    if (cell.span === 2) {
      return DUOTONE_BRAND_INKS[1];
    }
    const roll = rng();
    if (roll < DUOTONE_INK_WEIGHTS[0]) {
      return DUOTONE_BRAND_INKS[0];
    }
    if (roll < DUOTONE_INK_WEIGHTS[0] + DUOTONE_INK_WEIGHTS[1]) {
      return DUOTONE_BRAND_INKS[1];
    }
    return DUOTONE_BRAND_INKS[2];
  });

  return compositeCoverGrid(spec, placements, {
    backgroundHex: '#f3ede4',
    gutterPx: Math.max(4, Math.round(spec.height * 0.008)),
    grainAmount: 0.09,
    transformTile: (tile, _cell, index) =>
      applyDuotoneToneMap(tile.data, assignedInks[index]),
  });
}
