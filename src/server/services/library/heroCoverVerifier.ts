import type {LibraryHeroStyle} from '../../../schemas/libraryApi';

export const MAX_HERO_ITEMS = 24;
export const MAX_SPINE_HERO_ITEMS = 36;
export const MAX_MOSAIC_HERO_ITEMS = 42;
export const SUBTLE_EVOLUTION_PROBABILITY = 0.15;
export const MIN_HERO_COVER_WIDTH = 140;
export const MIN_HERO_COVER_HEIGHT = 200;
export const MIN_HERO_COVER_BYTES = 3500;
export const GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH = 9103;

export const MAX_CURATION_CANDIDATES = 200;
export const MAX_SPINE_CURATION_CANDIDATES = 240;
export const MAX_MOSAIC_CURATION_CANDIDATES = 260;
export const MAX_VERIFICATION_PROBES = 64;
export const MAX_SPINE_VERIFICATION_PROBES = 84;
export const MAX_MOSAIC_VERIFICATION_PROBES = 96;
export const VERIFICATION_CONCURRENCY = 8;

export function getTargetHeroItemCount(style?: LibraryHeroStyle): number {
  if (style === 'cover_mosaic') {
    return MAX_MOSAIC_HERO_ITEMS;
  }
  if (style === 'collector_spines') {
    return MAX_SPINE_HERO_ITEMS;
  }
  return MAX_HERO_ITEMS;
}

const COVER_CACHE_MAX_ENTRIES = 1000;
const COVER_CACHE_TTL_MS = 15 * 60 * 1000;

/**
 * Curated archival book-cloth palette inspired by classic linen & buckram bindings.
 * Guaranteed WCAG contrast for crisp spine lettering while harmonizing with Warm Archival Studio.
 */
export const ARCHIVAL_CLOTH_PALETTE = [
  '#2C3E50', // Deep Prussian Slate
  '#8C3B2B', // Terracotta Buckram
  '#2F5241', // Forest Linen
  '#6B4C35', // Umber Calfskin
  '#3B4D6B', // Archival Cobalt
  '#7A495A', // Muted Aubergine
  '#8A6232', // Ochre Cloth
  '#4A5550', // Warm Feldspar
  '#5C3D2E', // Espresso Morocco
  '#2E4A4E', // Deep Petrol
] as const;

const PLACEHOLDER_URL_SUBSTRINGS = [
  'placeholder',
  'no_cover',
  'nocover',
  'no-cover',
  'default_book',
  'image_not_available',
  'imagenotavailable',
  'blank.',
  'spacer.gif',
];

export interface RasterDimensions {
  width: number;
  height: number;
}

export type CoverQualityVerifier = (url: string) => Promise<boolean>;

interface CoverCacheEntry {
  isValid: boolean;
  expiresAtMs: number;
}

const coverQualityCache = new Map<string, CoverCacheEntry>();

export function clearCoverQualityCacheForTests(): void {
  coverQualityCache.clear();
}

export function hashStringToSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2147483647 || 1;
}

/**
 * Deterministically assigns an archival book-cloth hex color from book identity + genre.
 */
export function deriveBookAccentHex(
  seedText: string,
  primaryGenre?: string,
): string {
  const key = `${(primaryGenre || '').trim().toLowerCase()}::${seedText.trim().toLowerCase()}`;
  const index = hashStringToSeed(key) % ARCHIVAL_CLOTH_PALETTE.length;
  return ARCHIVAL_CLOTH_PALETTE[index];
}

/**
 * Upgrades known catalog thumbnail URLs to high-resolution HTTPS cover endpoints
 * and strips artificial page-curl effects.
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
      (_m, p1: string, p2: string) => (p2 ? p1 : ''),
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
  for (const token of PLACEHOLDER_URL_SUBSTRINGS) {
    if (lower.includes(token)) {
      return false;
    }
  }
  return true;
}

/**
 * Extracts pixel width and height directly from PNG, GIF, JPEG, or WebP binary headers.
 */
export function parseRasterDimensions(
  bytes: Uint8Array,
): RasterDimensions | null {
  if (bytes.length < 10) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR chunk
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) {
      return {width, height};
    }
    return null;
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    if (width > 0 && height > 0) {
      return {width, height};
    }
    return null;
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunkFourCc = String.fromCharCode(
      bytes[12],
      bytes[13],
      bytes[14],
      bytes[15],
    );
    if (
      chunkFourCc === 'VP8 ' &&
      bytes[23] === 0x9d &&
      bytes[24] === 0x01 &&
      bytes[25] === 0x2a
    ) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      if (width > 0 && height > 0) {
        return {width, height};
      }
    } else if (chunkFourCc === 'VP8L' && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      if (width > 0 && height > 0) {
        return {width, height};
      }
    } else if (chunkFourCc === 'VP8X') {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (width > 0 && height > 0) {
        return {width, height};
      }
    }
    return null;
  }

  // JPEG: FF D8 ... SOFn marker
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset++;
      }
      if (offset >= bytes.length) {
        break;
      }
      const marker = bytes[offset++];
      if (
        marker === 0xd8 ||
        marker === 0xd9 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd7)
      ) {
        continue;
      }
      if (offset + 1 >= bytes.length) {
        break;
      }
      const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
      if (segmentLength < 2) {
        break;
      }
      const isSofMarker =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSofMarker && offset + 6 < bytes.length) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
        if (width > 0 && height > 0) {
          return {width, height};
        }
        return null;
      }
      offset += segmentLength;
    }
  }

  return null;
}

function parseTotalByteLength(res: Response, loadedBytes: number): number {
  const contentRange = res.headers.get('content-range');
  if (contentRange) {
    const match = contentRange.match(/\/(\d+)$/);
    if (match) {
      const total = Number(match[1]);
      if (Number.isFinite(total) && total > 0) {
        return total;
      }
    }
  }
  if (res.status !== 206) {
    const contentLength = res.headers.get('content-length');
    if (contentLength) {
      const parsed = Number(contentLength);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
    return loadedBytes;
  }
  return Math.max(loadedBytes, MIN_HERO_COVER_BYTES);
}

function setCachedCoverVerdict(url: string, isValid: boolean): void {
  if (coverQualityCache.size >= COVER_CACHE_MAX_ENTRIES) {
    const oldestKey = coverQualityCache.keys().next().value;
    if (oldestKey !== undefined) {
      coverQualityCache.delete(oldestKey);
    }
  }
  coverQualityCache.set(url, {
    isValid,
    expiresAtMs: Date.now() + COVER_CACHE_TTL_MS,
  });
}

export interface VerifyCoverOptions {
  timeoutMs?: number;
}

/**
 * Strictly verifies that a book cover URL actually resolves to a real, high-resolution
 * raster edition cover (not a 404, HTML page, 1x1 pixel, 9,103-byte Google placeholder,
 * or tiny low-res thumbnail).
 */
export async function verifyHighQualityCoverUrl(
  rawUrl: string,
  options?: VerifyCoverOptions,
): Promise<boolean> {
  const url = upgradeCatalogCoverUrl(rawUrl);
  if (!isSyntacticallyPlausibleCoverUrl(url)) {
    return false;
  }

  const now = Date.now();
  const cached = coverQualityCache.get(url);
  if (cached && cached.expiresAtMs > now) {
    return cached.isValid;
  }

  const timeoutMs = options?.timeoutMs ?? 2400;

  const fetchBoundedBytes = async (useRange: boolean): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      };
      if (useRange) {
        headers.Range = 'bytes=0-65535';
      }
      return await fetch(url, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await fetchBoundedBytes(true);
    if (res.status === 416 || res.status === 400 || res.status === 501) {
      res = await fetchBoundedBytes(false);
    }

    if (!res.ok) {
      setCachedCoverVerdict(url, false);
      return false;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (
      contentType.includes('text/html') ||
      contentType.includes('application/json') ||
      contentType.includes('image/svg')
    ) {
      setCachedCoverVerdict(url, false);
      return false;
    }

    const arrayBuf = await res.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const totalBytes = parseTotalByteLength(res, bytes.byteLength);

    if (
      bytes.byteLength < 64 ||
      totalBytes < MIN_HERO_COVER_BYTES ||
      totalBytes === GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH
    ) {
      setCachedCoverVerdict(url, false);
      return false;
    }

    const dimensions = parseRasterDimensions(bytes);
    if (dimensions) {
      const aspectRatio = dimensions.width / dimensions.height;
      const passesGeometry =
        dimensions.width >= MIN_HERO_COVER_WIDTH &&
        dimensions.height >= MIN_HERO_COVER_HEIGHT &&
        aspectRatio >= 0.35 &&
        aspectRatio <= 1.18;
      setCachedCoverVerdict(url, passesGeometry);
      return passesGeometry;
    }

    // If header exceeded the 64KB range window (e.g., large EXIF segment on a high-res JPEG),
    // accept only when the confirmed payload is substantial and carries a raster magic signature.
    const isJpegOrPng =
      (bytes[0] === 0xff && bytes[1] === 0xd8) ||
      (bytes[0] === 0x89 && bytes[1] === 0x50);
    const isValidFallback = isJpegOrPng && totalBytes >= 12000;
    setCachedCoverVerdict(url, isValidFallback);
    return isValidFallback;
  } catch {
    setCachedCoverVerdict(url, false);
    return false;
  }
}
