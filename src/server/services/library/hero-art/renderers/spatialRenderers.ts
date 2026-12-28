import sharp from 'sharp';
import type {CoverAsset} from '../coverAssets';
import type {RawRgbImage, RenditionSpec} from '../renditions';
import {sharpToRawRgb} from '../renditions';
import {
  buildGrainOverlay,
  buildLightWashSvg,
  buildRoundedCoverSprite,
  buildShadowLayerSvg,
  buildVignetteSvg,
  clampNumber,
  type CompositeOverlay,
  createSolidCanvas,
  type RenderedPngSprite,
  type ShadowRectSpec,
} from './primitives';

// 4. Gallery Tilt

export const GALLERY_TILT_ANGLE_DEGREES = -12;

export interface TiltCardPosition {
  cx: number;
  cy: number;
  distanceFromCenter: number;
}

export function planGalleryTiltPositions(
  spec: RenditionSpec,
  coverWidth: number,
): {positions: TiltCardPosition[]; coverWidth: number; coverHeight: number} {
  const coverHeight = coverWidth * 1.5;
  const gap = coverWidth * 0.1;
  const stepX = coverWidth + gap;
  const stepY = coverHeight + gap;
  const radians = (GALLERY_TILT_ANGLE_DEGREES * Math.PI) / 180;
  const cosA = Math.cos(radians);
  const sinA = Math.sin(radians);

  const centerX = spec.width / 2;
  const centerY = spec.height * 0.45;
  const maxReach = Math.hypot(spec.width, spec.height) / 2 + stepY;
  const boundingRadius = Math.hypot(coverWidth, coverHeight) / 2;
  const maxCol = Math.ceil(maxReach / stepX) + 1;
  const maxRow = Math.ceil(maxReach / stepY) + 1;

  const positions: TiltCardPosition[] = [];
  for (let col = -maxCol; col <= maxCol; col++) {
    const stagger = (((col * 0.618034) % 1) + 1) % 1;
    for (let row = -maxRow; row <= maxRow; row++) {
      const localX = col * stepX;
      const localY = (row + stagger - 0.5) * stepY;
      const cx = centerX + localX * cosA - localY * sinA;
      const cy = centerY + localX * sinA + localY * cosA;
      if (
        cx + boundingRadius < 0 ||
        cx - boundingRadius > spec.width ||
        cy + boundingRadius < 0 ||
        cy - boundingRadius > spec.height
      ) {
        continue;
      }
      positions.push({
        cx,
        cy,
        distanceFromCenter: Math.hypot(cx - centerX, cy - centerY),
      });
    }
  }

  positions.sort((a, b) => a.distanceFromCenter - b.distanceFromCenter);
  return {positions, coverWidth, coverHeight};
}

const TILT_HEIGHT_RATIO: Record<RenditionSpec['key'], number> = {
  panorama: 0.3,
  standard: 0.3,
  compact: 0.34,
};

export async function renderGalleryTilt(
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
): Promise<RawRgbImage> {
  const coverWidth = Math.round(spec.height * TILT_HEIGHT_RATIO[spec.key]);
  const {positions, coverHeight} = planGalleryTiltPositions(spec, coverWidth);
  const cornerRadius = coverWidth * 0.03;

  const placements = positions.map((pos, idx) => ({
    pos,
    asset: covers[idx % covers.length],
  }));

  const uniqueAssets = Array.from(new Set(placements.map(p => p.asset)));
  const spriteMap = new Map<CoverAsset, RenderedPngSprite>();
  await Promise.all(
    uniqueAssets.map(async asset => {
      const sprite = await buildRoundedCoverSprite(
        asset,
        coverWidth,
        coverHeight,
        cornerRadius,
        GALLERY_TILT_ANGLE_DEGREES,
      );
      spriteMap.set(asset, sprite);
    }),
  );

  const shadowRects: ShadowRectSpec[] = placements.map(({pos}) => ({
    x: pos.cx - coverWidth / 2,
    y: pos.cy - coverHeight / 2,
    width: coverWidth,
    height: coverHeight,
    radius: cornerRadius,
    rotateDegrees: GALLERY_TILT_ANGLE_DEGREES,
  }));

  const canvas = {width: spec.width, height: spec.height};
  const overlays: CompositeOverlay[] = [
    {input: buildLightWashSvg(canvas, '#7a4a2e', 0.55)},
    {
      input: buildShadowLayerSvg(canvas, shadowRects, {
        blur: coverWidth * 0.07,
        opacity: 0.6,
        offsetY: coverWidth * 0.07,
      }),
    },
    {
      input: buildShadowLayerSvg(canvas, shadowRects, {
        blur: coverWidth * 0.012,
        opacity: 0.45,
        offsetY: coverWidth * 0.012,
      }),
    },
  ];

  for (const {pos, asset} of placements) {
    const sprite = spriteMap.get(asset);
    if (!sprite) {
      continue;
    }
    overlays.push({
      input: sprite.buffer,
      left: Math.round(pos.cx - sprite.width / 2),
      top: Math.round(pos.cy - sprite.height / 2),
    });
  }

  overlays.push({input: buildLightWashSvg(canvas, '#fff7ed', 0.08)});
  overlays.push({input: buildVignetteSvg(canvas, 0.55)});
  overlays.push(await buildGrainOverlay(0.06));

  const pngBuffer = await createSolidCanvas(spec.width, spec.height, '#16120f')
    .composite(overlays)
    .png({compressionLevel: 0})
    .toBuffer();

  return sharpToRawRgb(sharp(pngBuffer));
}

// 5. Spotlight

const SPOTLIGHT_COUNTS: Record<RenditionSpec['key'], number> = {
  panorama: 7,
  standard: 5,
  compact: 3,
};

const SPOTLIGHT_DISTANCE_SCALES = [1, 0.88, 0.78, 0.7] as const;

export function computeCenterOutSlotOrder(count: number): number[] {
  const center = Math.floor(count / 2);
  const order = [center];
  for (let offset = 1; order.length < count; offset++) {
    if (center + offset < count) {
      order.push(center + offset);
    }
    if (center - offset >= 0 && order.length < count) {
      order.push(center - offset);
    }
  }
  return order;
}

async function buildAmbientCoverBackdrop(
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
): Promise<Buffer> {
  const gridWidth = 160;
  const gridHeight = Math.max(
    40,
    Math.round((gridWidth * spec.height) / spec.width),
  );
  const cols = Math.max(
    2,
    Math.ceil(Math.sqrt((covers.length * gridWidth) / gridHeight)),
  );
  const rows = Math.max(1, Math.ceil(covers.length / cols));
  const cellW = Math.ceil(gridWidth / cols);
  const cellH = Math.ceil(gridHeight / rows);

  const totalCells = cols * rows;
  const patches: CompositeOverlay[] = await Promise.all(
    Array.from({length: totalCells}, async (_, idx) => {
      const asset = covers[idx % covers.length];
      const patchBuf = await sharp(asset.buffer)
        .rotate()
        .resize(cellW, cellH, {fit: 'cover'})
        .removeAlpha()
        .toColourspace('srgb')
        .toBuffer();
      return {
        input: patchBuf,
        left: Math.min(gridWidth - cellW, (idx % cols) * cellW),
        top: Math.min(gridHeight - cellH, Math.floor(idx / cols) * cellH),
      };
    }),
  );

  const mosaic = await createSolidCanvas(gridWidth, gridHeight, '#1c1917')
    .composite(patches)
    .png()
    .toBuffer();

  const diffused = await sharp(mosaic)
    .resize(
      Math.max(12, Math.round(gridWidth / 4)),
      Math.max(6, Math.round(gridHeight / 4)),
      {
        kernel: 'cubic',
      },
    )
    .blur(3.2)
    .resize(gridWidth, gridHeight, {kernel: 'cubic'})
    .blur(gridWidth * 0.065)
    .png()
    .toBuffer();

  return sharp(diffused)
    .resize(spec.width, spec.height, {fit: 'fill', kernel: 'cubic'})
    .modulate({brightness: 0.56, saturation: 0.96})
    .png({compressionLevel: 0})
    .toBuffer();
}

interface SpotlightSlot {
  asset: CoverAsset;
  width: number;
  height: number;
}

export async function renderSpotlight(
  covers: readonly CoverAsset[],
  spec: RenditionSpec,
): Promise<RawRgbImage> {
  const slotCount = Math.min(SPOTLIGHT_COUNTS[spec.key], covers.length);
  const lineup = covers.slice(0, slotCount);
  const slotOrder = computeCenterOutSlotOrder(slotCount);
  const centerSlot = Math.floor(slotCount / 2);

  const leadHeight =
    spec.height *
    (spec.key === 'compact' ? 0.55 : spec.key === 'panorama' ? 0.6 : 0.58);

  const slots: SpotlightSlot[] = Array.from({length: slotCount}, () => ({
    asset: lineup[0],
    width: 0,
    height: 0,
  }));
  lineup.forEach((asset, idx) => {
    const slot = slotOrder[idx];
    const dist = Math.min(3, Math.abs(slot - centerSlot));
    const height = leadHeight * SPOTLIGHT_DISTANCE_SCALES[dist];
    const aspect = clampNumber(asset.width / asset.height, 0.6, 0.78);
    slots[slot] = {asset, width: height * aspect, height};
  });

  let gap = leadHeight * 0.08;
  let totalWidth =
    slots.reduce((acc, item) => acc + item.width, 0) +
    gap * Math.max(0, slotCount - 1);
  const maxAllowedWidth = spec.width * 0.86;
  let scaleFactor = 1;
  if (totalWidth > maxAllowedWidth) {
    scaleFactor = maxAllowedWidth / totalWidth;
    gap *= scaleFactor;
    totalWidth = maxAllowedWidth;
  }

  const centerY = spec.height * (spec.key === 'panorama' ? 0.42 : 0.44);
  let cursorX = (spec.width - totalWidth) / 2;
  const placedRects = slots.map(slot => {
    const width = slot.width * scaleFactor;
    const height = slot.height * scaleFactor;
    const entry = {
      asset: slot.asset,
      x: cursorX,
      y: centerY - height / 2,
      width,
      height,
    };
    cursorX += width + gap;
    return entry;
  });

  const canvas = {width: spec.width, height: spec.height};
  const cornerRadius = leadHeight * scaleFactor * 0.014;
  const shadowRects: ShadowRectSpec[] = placedRects.map(rect => ({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    radius: cornerRadius,
  }));

  const overlays: CompositeOverlay[] = [
    {input: buildVignetteSvg(canvas, 0.52)},
    {
      input: buildShadowLayerSvg(canvas, shadowRects, {
        blur: leadHeight * 0.06,
        opacity: 0.58,
        offsetY: leadHeight * 0.045,
      }),
    },
    {
      input: buildShadowLayerSvg(canvas, shadowRects, {
        blur: leadHeight * 0.012,
        opacity: 0.48,
        offsetY: leadHeight * 0.009,
      }),
    },
  ];

  const sprites = await Promise.all(
    placedRects.map(rect =>
      buildRoundedCoverSprite(
        rect.asset,
        rect.width,
        rect.height,
        cornerRadius,
      ),
    ),
  );
  sprites.forEach((sprite, idx) => {
    overlays.push({
      input: sprite.buffer,
      left: Math.round(placedRects[idx].x),
      top: Math.round(placedRects[idx].y),
    });
  });

  const rimHighlights = placedRects
    .map(
      rect =>
        `<rect x="${(rect.x + 0.75).toFixed(1)}" y="${(rect.y + 0.75).toFixed(1)}" width="${Math.max(1, rect.width - 1.5).toFixed(1)}" height="${Math.max(1, rect.height - 1.5).toFixed(1)}" rx="${cornerRadius.toFixed(1)}"/>`,
    )
    .join('');
  overlays.push({
    input: Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.width}" height="${spec.height}"><g fill="none" stroke="#ffffff" stroke-opacity="0.16" stroke-width="1.5">${rimHighlights}</g></svg>`,
    ),
  });
  overlays.push(await buildGrainOverlay(0.065));

  const backdrop = await buildAmbientCoverBackdrop(
    covers.slice(0, Math.max(slotCount, 8)),
    spec,
  );
  const pngBuffer = await sharp(backdrop)
    .composite(overlays)
    .png({compressionLevel: 0})
    .toBuffer();

  return sharpToRawRgb(sharp(pngBuffer));
}
