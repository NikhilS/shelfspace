import sharp, {type Sharp} from 'sharp';
import type {
  HeroPlaceholder,
  HeroRenditionKey,
} from '../../../../schemas/library';

export interface RenditionSpec {
  key: HeroRenditionKey;
  width: number;
  height: number;
}

/**
 * Native per-surface output renditions:
 * - `panorama` (3:1): Desktop `LibraryHeader` (>= 1024px)
 * - `standard` (16:9): `LibraryCard`, `LibraryHeroLightboxDialog`, tablet header (640–1023px)
 * - `compact` (4:3): Mobile `LibraryHeader` (< 640px)
 */
export const RENDITION_SPECS: readonly RenditionSpec[] = [
  {key: 'panorama', width: 3000, height: 1000},
  {key: 'standard', width: 1920, height: 1080},
  {key: 'compact', width: 1200, height: 900},
];

export function getRenditionSpec(key: HeroRenditionKey): RenditionSpec {
  const found = RENDITION_SPECS.find(spec => spec.key === key);
  if (!found) {
    throw new Error(`Unknown hero rendition key '${key}'`);
  }
  return found;
}

export interface RawRgbImage {
  data: Buffer;
  width: number;
  height: number;
  channels: 3;
}

export function rawToSharp(image: RawRgbImage): Sharp {
  return sharp(image.data, {
    raw: {
      width: image.width,
      height: image.height,
      channels: 3,
    },
  });
}

export async function sharpToRawRgb(pipeline: Sharp): Promise<RawRgbImage> {
  const {data, info} = await pipeline
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({resolveWithObject: true});
  return {
    data,
    width: info.width,
    height: info.height,
    channels: 3,
  };
}

export async function encodeRenditionWebp(image: RawRgbImage): Promise<Buffer> {
  return rawToSharp(image)
    .webp({quality: 82, effort: 4, smartSubsample: true})
    .toBuffer();
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function rgbToHex(r: number, g: number, b: number): string {
  const hex = [r, g, b]
    .map(channel => clampByte(channel).toString(16).padStart(2, '0'))
    .join('');
  return `#${hex}`;
}

/**
 * Generates an inline instant-paint placeholder (~32px blurred WebP LQIP + mean hex color)
 * stored directly on `heroConfig` so banners paint in 0ms with zero layout shift or flash.
 */
export async function buildHeroPlaceholder(
  image: RawRgbImage,
): Promise<HeroPlaceholder> {
  const stats = await rawToSharp(image).stats();
  const r = stats.channels[0]?.mean ?? 34;
  const g = stats.channels[1]?.mean ?? 30;
  const b = stats.channels[2]?.mean ?? 27;

  const lqipWidth = 32;
  const lqipHeight = Math.max(
    10,
    Math.round((lqipWidth * image.height) / image.width),
  );
  const lqipBuffer = await rawToSharp(image)
    .resize(lqipWidth, lqipHeight, {fit: 'fill'})
    .blur(1.2)
    .webp({quality: 45, effort: 4})
    .toBuffer();

  return {
    color: rgbToHex(r, g, b),
    lqip: `data:image/webp;base64,${lqipBuffer.toString('base64')}`,
  };
}
