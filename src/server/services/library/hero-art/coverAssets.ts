import crypto from 'node:crypto';
import sharp from 'sharp';

export const MIN_COVER_WIDTH = 180;
export const MIN_COVER_HEIGHT = 260;
export const MIN_COVER_ASPECT = 0.5;
export const MAX_COVER_ASPECT = 0.85;
export const MIN_COVER_BYTES = 2048;
export const MAX_COVER_BYTES = 4 * 1024 * 1024;
export const GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH = 9103;
export const MIN_COVER_CHANNEL_STDEV = 12;
export const MIN_COVER_DISTINCT_COLORS = 20;
export const COVER_FETCH_TIMEOUT_MS = 4000;
export const COVER_FETCH_CONCURRENCY = 8;

const PLACEHOLDER_URL_SUBSTRINGS = [
  'placeholder',
  'no_cover',
  'nocover',
  'no-cover',
  'default_book',
  'default-cover',
  'image_not_available',
  'imagenotavailable',
  'blank.',
  'spacer.gif',
];

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

export interface CoverAsset {
  url: string;
  buffer: Buffer;
  sha1: string;
  width: number;
  height: number;
  keyRgb: RgbColor;
  keyHsl: HslColor;
}

export type CoverAssetFetcher = (url: string) => Promise<CoverAsset | null>;

/**
 * Upgrades known catalog thumbnail URLs to high-resolution HTTPS cover endpoints
 * and removes synthetic page-curl overlays.
 */
export function upgradeCatalogCoverUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return '';
  }

  let upgraded = trimmed;
  if (
    upgraded.startsWith('http://') &&
    (upgraded.includes('books.google.com') ||
      upgraded.includes('books.googleusercontent.com') ||
      upgraded.includes('covers.openlibrary.org') ||
      upgraded.includes('images-na.ssl-images-amazon.com') ||
      upgraded.includes('m.media-amazon.com'))
  ) {
    upgraded = `https://${upgraded.slice('http://'.length)}`;
  }

  if (upgraded.includes('covers.openlibrary.org')) {
    upgraded = upgraded.replace(/-[SM]\.(jpg|jpeg|png)(\?.*)?$/i, '-L.$1$2');
  }

  if (
    upgraded.includes('books.google.com/books') ||
    upgraded.includes('books.googleusercontent.com')
  ) {
    upgraded = upgraded.replace(
      /([?&])edge=curl(&?)/gi,
      (_match, prefix: string, trailingAmp: string) =>
        trailingAmp ? prefix : '',
    );
    upgraded = upgraded.replace(/([?&])zoom=[25]\b/gi, '$1zoom=1');
    upgraded = upgraded.replace(/[?&]$/, '');
  }

  return upgraded;
}

export function isSyntacticallyPlausibleCoverUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  if (lower.endsWith('.svg')) {
    return false;
  }
  return !PLACEHOLDER_URL_SUBSTRINGS.some(token => lower.includes(token));
}

export function rgbToHsl(r: number, g: number, b: number): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) {
    return {h: 0, s: 0, l};
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  return {h: (h * 60) % 360, s, l};
}

/**
 * Counts distinct 4-bit-quantized RGB buckets in a raw 3-channel thumbnail.
 * Text-only stock frames ("Cover Coming Soon") yield < 20 buckets whereas genuine
 * book cover art exceeds 20.
 */
export function countQuantizedDistinctColors(rgb: Uint8Array): number {
  const buckets = new Set<number>();
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const key =
      ((rgb[i] >> 4) << 8) | ((rgb[i + 1] >> 4) << 4) | (rgb[i + 2] >> 4);
    buckets.add(key);
  }
  return buckets.size;
}

/**
 * Computes a cover's perceptual key color using chroma-squared weighting and
 * circular hue averaging across a downsampled thumbnail, preventing cream/black
 * margins from washing out the cover's defining hue.
 */
export function computePerceptualKeyColor(rgb: Uint8Array): {
  rgb: RgbColor;
  hsl: HslColor;
} {
  const pixels = Math.floor(rgb.length / 3);
  if (pixels === 0) {
    return {rgb: {r: 128, g: 128, b: 128}, hsl: {h: 0, s: 0, l: 0.5}};
  }

  let weightSum = 0;
  let sinSum = 0;
  let cosSum = 0;
  let satSum = 0;
  let lightSum = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let totalLight = 0;

  for (let i = 0; i < pixels; i++) {
    const r = rgb[i * 3];
    const g = rgb[i * 3 + 1];
    const b = rgb[i * 3 + 2];
    const hsl = rgbToHsl(r, g, b);
    totalLight += hsl.l;
    const chroma = hsl.s * (1 - Math.abs(2 * hsl.l - 1));
    const weight = chroma * chroma;
    if (weight <= 0) {
      continue;
    }
    weightSum += weight;
    const radians = (hsl.h * Math.PI) / 180;
    sinSum += Math.sin(radians) * weight;
    cosSum += Math.cos(radians) * weight;
    satSum += hsl.s * weight;
    lightSum += hsl.l * weight;
    rSum += r * weight;
    gSum += g * weight;
    bSum += b * weight;
  }

  const meanLight = totalLight / pixels;
  if (weightSum / pixels < 0.02) {
    const gray = Math.round(meanLight * 255);
    return {
      rgb: {r: gray, g: gray, b: gray},
      hsl: {h: 0, s: 0, l: meanLight},
    };
  }

  const hue = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  return {
    rgb: {
      r: Math.round(rSum / weightSum),
      g: Math.round(gSum / weightSum),
      b: Math.round(bSum / weightSum),
    },
    hsl: {
      h: hue,
      s: satSum / weightSum,
      l: lightSum / weightSum,
    },
  };
}

/**
 * Strictly validates a downloaded cover image buffer with Sharp: enforces
 * minimum dimensions, book-cover aspect ratio, non-flat variance, distinct color
 * richness, and extracts SHA-1 + perceptual key color.
 */
export async function analyzeCoverBuffer(
  url: string,
  buffer: Buffer,
): Promise<CoverAsset | null> {
  if (
    buffer.length < MIN_COVER_BYTES ||
    buffer.length > MAX_COVER_BYTES ||
    buffer.length === GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH
  ) {
    return null;
  }

  try {
    const pipeline = sharp(buffer, {failOn: 'error'}).rotate();
    const metadata = await pipeline.metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (width < MIN_COVER_WIDTH || height < MIN_COVER_HEIGHT) {
      return null;
    }
    const aspect = width / height;
    if (aspect < MIN_COVER_ASPECT || aspect > MAX_COVER_ASPECT) {
      return null;
    }

    const srgbPipeline = pipeline.clone().removeAlpha().toColourspace('srgb');
    const [stats, thumbBuffer] = await Promise.all([
      srgbPipeline.clone().stats(),
      srgbPipeline.clone().resize(24, 36, {fit: 'fill'}).raw().toBuffer(),
    ]);

    const colorChannels = stats.channels.slice(0, 3);
    const meanStdev =
      colorChannels.reduce((acc, ch) => acc + ch.stdev, 0) /
      Math.max(1, colorChannels.length);
    if (meanStdev < MIN_COVER_CHANNEL_STDEV) {
      return null;
    }

    if (countQuantizedDistinctColors(thumbBuffer) < MIN_COVER_DISTINCT_COLORS) {
      return null;
    }

    const key = computePerceptualKeyColor(thumbBuffer);
    const sha1 = crypto.createHash('sha1').update(buffer).digest('hex');

    return {
      url,
      buffer,
      sha1,
      width,
      height,
      keyRgb: key.rgb,
      keyHsl: key.hsl,
    };
  } catch {
    return null;
  }
}

interface CoverAssetCacheEntry {
  asset: CoverAsset | null;
  expiresAtMs: number;
}

const COVER_ASSET_CACHE_TTL_MS = 15 * 60 * 1000;
const COVER_ASSET_CACHE_MAX_ENTRIES = 400;
const coverAssetCache = new Map<string, CoverAssetCacheEntry>();

export function clearCoverAssetCacheForTests(): void {
  coverAssetCache.clear();
}

export async function fetchCoverAsset(
  rawUrl: string,
): Promise<CoverAsset | null> {
  const url = upgradeCatalogCoverUrl(rawUrl);
  if (!isSyntacticallyPlausibleCoverUrl(url)) {
    return null;
  }

  const now = Date.now();
  const cached = coverAssetCache.get(url);
  if (cached && cached.expiresAtMs > now) {
    return cached.asset;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COVER_FETCH_TIMEOUT_MS);
  let asset: CoverAsset | null = null;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const declaredBytes = Number(res.headers.get('content-length') || 0);
    if (
      res.ok &&
      (contentType === '' || contentType.startsWith('image/')) &&
      !contentType.includes('svg') &&
      !(declaredBytes > MAX_COVER_BYTES)
    ) {
      const bytes = Buffer.from(await res.arrayBuffer());
      asset = await analyzeCoverBuffer(url, bytes);
    }
  } catch {
    asset = null;
  } finally {
    clearTimeout(timer);
  }

  if (coverAssetCache.size >= COVER_ASSET_CACHE_MAX_ENTRIES) {
    const oldestKey = coverAssetCache.keys().next().value;
    if (oldestKey !== undefined) {
      coverAssetCache.delete(oldestKey);
    }
  }
  coverAssetCache.set(url, {
    asset,
    expiresAtMs: Date.now() + COVER_ASSET_CACHE_TTL_MS,
  });

  return asset;
}

export interface VerifiedCandidateCover<Candidate> {
  candidate: Candidate;
  asset: CoverAsset;
}

/**
 * Fetches ordered candidate covers with bounded concurrency until `targetCount`
 * verified covers are collected. If two distinct URLs return byte-identical images
 * (a shared publisher "No Cover Available" graphic), both are evicted and that SHA-1 is blacklisted.
 */
export async function collectVerifiedCovers<
  Candidate extends {coverUrl: string},
>(
  orderedCandidates: readonly Candidate[],
  targetCount: number,
  fetcher: CoverAssetFetcher = fetchCoverAsset,
): Promise<Array<VerifiedCandidateCover<Candidate>>> {
  const accepted: Array<VerifiedCandidateCover<Candidate>> = [];
  const seenUrls = new Set<string>();
  const seenSha1 = new Set<string>();
  const blacklistedSha1 = new Set<string>();

  for (
    let offset = 0;
    offset < orderedCandidates.length && accepted.length < targetCount;
    offset += COVER_FETCH_CONCURRENCY
  ) {
    const batch = orderedCandidates.slice(
      offset,
      offset + COVER_FETCH_CONCURRENCY,
    );
    const assets = await Promise.all(batch.map(item => fetcher(item.coverUrl)));

    for (let i = 0; i < batch.length; i++) {
      const candidate = batch[i];
      const asset = assets[i];
      if (!asset || seenUrls.has(asset.url)) {
        continue;
      }
      seenUrls.add(asset.url);

      if (blacklistedSha1.has(asset.sha1)) {
        continue;
      }
      if (seenSha1.has(asset.sha1)) {
        blacklistedSha1.add(asset.sha1);
        const priorIdx = accepted.findIndex(
          entry => entry.asset.sha1 === asset.sha1,
        );
        if (priorIdx >= 0) {
          accepted.splice(priorIdx, 1);
        }
        continue;
      }

      if (accepted.length < targetCount) {
        seenSha1.add(asset.sha1);
        accepted.push({candidate, asset});
      }
    }
  }

  return accepted;
}
