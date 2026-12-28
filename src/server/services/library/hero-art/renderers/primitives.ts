import sharp, {type OverlayOptions, type Sharp} from 'sharp';
import {createSeededRng} from '../../../../../lib/clustering';
import type {CoverAsset} from '../coverAssets';
import type {RawRgbImage} from '../renditions';

export type CompositeOverlay = OverlayOptions;

export interface Dimensions {
  width: number;
  height: number;
}

export function clampNumber(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createSolidCanvas(
  width: number,
  height: number,
  hexColor: string,
): Sharp {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: hexColor,
    },
  });
}

export async function fitCoverRgb(
  asset: CoverAsset,
  width: number,
  height: number,
): Promise<RawRgbImage> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const data = await sharp(asset.buffer)
    .rotate()
    .resize(w, h, {fit: 'cover', position: 'centre', kernel: 'lanczos3'})
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer();
  return {data, width: w, height: h, channels: 3};
}

export function toRawOverlay(
  image: RawRgbImage,
  left: number,
  top: number,
): CompositeOverlay {
  return {
    input: image.data,
    raw: {
      width: image.width,
      height: image.height,
      channels: 3,
    },
    left: Math.round(left),
    top: Math.round(top),
  };
}

export interface RenderedPngSprite {
  buffer: Buffer;
  width: number;
  height: number;
}

export async function buildRoundedCoverSprite(
  asset: CoverAsset,
  width: number,
  height: number,
  cornerRadius: number,
  rotateDegrees = 0,
): Promise<RenderedPngSprite> {
  const fitted = await fitCoverRgb(asset, width, height);
  const maskSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fitted.width}" height="${fitted.height}"><rect width="${fitted.width}" height="${fitted.height}" rx="${cornerRadius.toFixed(1)}" ry="${cornerRadius.toFixed(1)}" fill="#ffffff"/></svg>`,
  );

  let pipeline = sharp(fitted.data, {
    raw: {width: fitted.width, height: fitted.height, channels: 3},
  })
    .ensureAlpha()
    .composite([{input: maskSvg, blend: 'dest-in'}]);

  if (rotateDegrees !== 0) {
    const intermediate = await pipeline.png({compressionLevel: 1}).toBuffer();
    pipeline = sharp(intermediate).rotate(rotateDegrees, {
      background: {r: 0, g: 0, b: 0, alpha: 0},
    });
  }

  const {data, info} = await pipeline
    .png({compressionLevel: 1})
    .toBuffer({resolveWithObject: true});
  return {buffer: data, width: info.width, height: info.height};
}

export interface ShadowRectSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  rotateDegrees?: number;
}

export function buildShadowLayerSvg(
  canvas: Dimensions,
  rects: readonly ShadowRectSpec[],
  options: {
    blur: number;
    opacity: number;
    offsetY: number;
    color?: string;
  },
): Buffer {
  const fill = options.color ?? '#000000';
  const elements = rects
    .map(rect => {
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2 + options.offsetY;
      const transform = rect.rotateDegrees
        ? ` transform="rotate(${rect.rotateDegrees.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"`
        : '';
      return `<rect x="${rect.x.toFixed(1)}" y="${(rect.y + options.offsetY).toFixed(1)}" width="${rect.width.toFixed(1)}" height="${rect.height.toFixed(1)}" rx="${(rect.radius ?? 0).toFixed(1)}"${transform}/>`;
    })
    .join('');

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}"><defs><filter id="sh" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${options.blur.toFixed(1)}"/></filter></defs><g fill="${fill}" fill-opacity="${options.opacity.toFixed(3)}" filter="url(#sh)">${elements}</g></svg>`,
  );
}

export function buildVignetteSvg(canvas: Dimensions, strength: number): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" preserveAspectRatio="none"><defs><radialGradient id="vg" cx="50%" cy="44%" r="76%"><stop offset="54%" stop-color="#000000" stop-opacity="0"/><stop offset="100%" stop-color="#000000" stop-opacity="${strength.toFixed(3)}"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#vg)"/></svg>`,
  );
}

export function buildLightWashSvg(
  canvas: Dimensions,
  color: string,
  opacity: number,
): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}"><defs><radialGradient id="lw" cx="22%" cy="8%" r="82%"><stop offset="0%" stop-color="${color}" stop-opacity="${opacity.toFixed(3)}"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#lw)"/></svg>`,
  );
}

const deterministicGrainCache = new Map<number, Buffer>();
let baseNoisePixels: Buffer | null = null;

function getDeterministicNoisePixels(): Buffer {
  if (baseNoisePixels) {
    return baseNoisePixels;
  }
  const size = 256 * 256;
  const buf = Buffer.allocUnsafe(size * 3);
  const rng = createSeededRng(0x9e3779b9);

  for (let i = 0; i < size; i++) {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    const normal = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const value = clampNumber(Math.round(128 + normal * 38), 0, 255);
    buf[i * 3] = value;
    buf[i * 3 + 1] = value;
    buf[i * 3 + 2] = value;
  }
  baseNoisePixels = buf;
  return buf;
}

/**
 * Builds a 100% seed-deterministic tileable film-grain PNG overlay so identical
 * seeds produce byte-identical rendered banners across runs and platforms.
 */
export async function buildGrainOverlay(
  amount: number,
): Promise<CompositeOverlay> {
  const key = Math.round(clampNumber(amount, 0, 1) * 1000);
  let tile = deterministicGrainCache.get(key);
  if (!tile) {
    const pixels = getDeterministicNoisePixels();
    tile = await sharp(pixels, {
      raw: {width: 256, height: 256, channels: 3},
    })
      .ensureAlpha(key / 1000)
      .png({compressionLevel: 4})
      .toBuffer();
    deterministicGrainCache.set(key, tile);
  }
  return {
    input: tile,
    tile: true,
    blend: 'overlay',
  };
}

export function perceivedCoverLightness(asset: CoverAsset): number {
  const {r, g, b} = asset.keyRgb;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
