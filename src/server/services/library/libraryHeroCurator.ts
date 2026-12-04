import {FieldValue} from 'firebase-admin/firestore';
import {TRPCError} from '@trpc/server';
import {createSeededRng, kmeans} from '../../../lib/clustering';
import {validateFirestoreWritePayload} from '../../../schemas/common';
import {
  storedLibraryDocSchema,
  type HeroShowcaseItem,
  type LibraryHeroConfig,
  type LibraryHeroStyle,
} from '../../../schemas/libraryApi';
import type {StoredBookDetailsDoc, StoredBookDoc} from '../../../types';
import {
  bookDetailsDocConverter,
  bookDocConverter,
} from '../book/bookPartitioner';
import {formatFirestoreAdminError, getAdminDb} from '../firebaseAdmin';
import {parseAndSelfHealLibrarySnapshot} from './libraryCrudService';
import {LibraryMetadataCache} from './libraryMetadataCache';

export const MAX_HERO_ITEMS = 24;
export const MAX_SPINE_HERO_ITEMS = 36;
export const MAX_MOSAIC_HERO_ITEMS = 42;
export const SUBTLE_EVOLUTION_PROBABILITY = 0.15;
export const MIN_HERO_COVER_WIDTH = 140;
export const MIN_HERO_COVER_HEIGHT = 200;
export const MIN_HERO_COVER_BYTES = 3500;
export const GOOGLE_BOOKS_PLACEHOLDER_BYTE_LENGTH = 9103;

const MAX_CURATION_CANDIDATES = 200;
const MAX_SPINE_CURATION_CANDIDATES = 240;
const MAX_MOSAIC_CURATION_CANDIDATES = 260;
const MAX_VERIFICATION_PROBES = 64;
const MAX_SPINE_VERIFICATION_PROBES = 84;
const MAX_MOSAIC_VERIFICATION_PROBES = 96;
const VERIFICATION_CONCURRENCY = 8;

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

export interface CurateLibraryHeroOptions {
  style?: LibraryHeroStyle;
  reshuffle?: boolean;
  seed?: number;
  coverVerifier?: CoverQualityVerifier;
}

export interface CurateLibraryHeroResult {
  heroConfig: LibraryHeroConfig | null;
  heroImageUrl: string | null;
  sampledThemes: string[];
}

export interface EvolveLibraryHeroOptions {
  rng?: () => number;
  coverVerifier?: CoverQualityVerifier;
}

interface CoverCacheEntry {
  isValid: boolean;
  expiresAtMs: number;
}

interface CandidateBookRecord {
  id: string;
  book: StoredBookDoc;
  details?: StoredBookDetailsDoc;
  upgradedCoverUrl: string;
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

/**
 * Strictly verifies that a book cover URL actually resolves to a real, high-resolution
 * raster edition cover (not a 404, HTML page, 1x1 pixel, 9,103-byte Google placeholder,
 * or tiny low-res thumbnail).
 */
export async function verifyHighQualityCoverUrl(
  rawUrl: string,
  options?: {timeoutMs?: number},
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

function normalizeUnitVector(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 1e-12) {
    return vec.slice();
  }
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

function cosineSimilarityUnit(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}

export interface SemanticClusterAssignment {
  clusterByBookId: Map<string, number>;
  totalClusters: number;
  unitEmbeddingByBookId: Map<string, number[]>;
}

/**
 * Partitions candidate books into semantic clusters using persisted constellation clusterIds,
 * live K-Means++ over L2-normalized synopsis embeddings, or genre/author strata as fallback.
 */
export function assignSemanticClusters(
  candidates: CandidateBookRecord[],
  seed: number,
): SemanticClusterAssignment {
  const clusterByBookId = new Map<string, number>();
  const unitEmbeddingByBookId = new Map<string, number[]>();

  if (candidates.length === 0) {
    return {clusterByBookId, totalClusters: 0, unitEmbeddingByBookId};
  }

  // Record normalized embeddings for any book that has one
  const dimensionCounts = new Map<number, number>();
  for (const item of candidates) {
    const emb = item.details?.embedding;
    if (Array.isArray(emb) && emb.length >= 2) {
      dimensionCounts.set(
        emb.length,
        (dimensionCounts.get(emb.length) || 0) + 1,
      );
    }
  }
  let dominantDim = 0;
  let dominantDimCount = 0;
  for (const [dim, count] of dimensionCounts.entries()) {
    if (count > dominantDimCount) {
      dominantDim = dim;
      dominantDimCount = count;
    }
  }
  if (dominantDim > 0) {
    for (const item of candidates) {
      const emb = item.details?.embedding;
      if (Array.isArray(emb) && emb.length === dominantDim) {
        unitEmbeddingByBookId.set(item.id, normalizeUnitVector(emb));
      }
    }
  }

  // Strategy 1: Persisted constellation clusterCoordinates.clusterId (>= 50% coverage)
  const withPersistedCluster = candidates.filter(
    c =>
      typeof c.details?.clusterCoordinates?.clusterId === 'number' &&
      c.details.clusterCoordinates.clusterId >= 0,
  );
  if (
    withPersistedCluster.length >= 2 &&
    withPersistedCluster.length >= Math.ceil(candidates.length * 0.5)
  ) {
    const rawToContiguous = new Map<number, number>();
    const genreToCluster = new Map<string, number>();

    for (const item of withPersistedCluster) {
      const rawId = item.details!.clusterCoordinates!.clusterId!;
      let mapped = rawToContiguous.get(rawId);
      if (mapped === undefined) {
        mapped = rawToContiguous.size;
        rawToContiguous.set(rawId, mapped);
      }
      clusterByBookId.set(item.id, mapped);
      const genreKey = item.book.primaryGenreLower?.trim();
      if (genreKey && !genreToCluster.has(genreKey)) {
        genreToCluster.set(genreKey, mapped);
      }
    }

    let nextClusterId = rawToContiguous.size;
    for (const item of candidates) {
      if (clusterByBookId.has(item.id)) {
        continue;
      }
      const genreKey = item.book.primaryGenreLower?.trim();
      if (genreKey && genreToCluster.has(genreKey)) {
        clusterByBookId.set(item.id, genreToCluster.get(genreKey)!);
      } else {
        const assigned = nextClusterId;
        if (genreKey) {
          genreToCluster.set(genreKey, assigned);
        }
        clusterByBookId.set(item.id, assigned);
        nextClusterId = Math.min(nextClusterId + 1, 16);
      }
    }

    const distinctClusters = new Set(clusterByBookId.values()).size;
    return {
      clusterByBookId,
      totalClusters: distinctClusters,
      unitEmbeddingByBookId,
    };
  }

  // Strategy 2: Live K-Means++ over L2-normalized vector embeddings (>= 4 embedded books)
  const embeddedCandidates = candidates.filter(c =>
    unitEmbeddingByBookId.has(c.id),
  );
  if (embeddedCandidates.length >= 4) {
    const vectors = embeddedCandidates.map(c =>
      unitEmbeddingByBookId.get(c.id)!,
    );
    const targetK = Math.min(
      10,
      Math.max(2, Math.round(Math.sqrt(embeddedCandidates.length))),
    );
    const assignments = kmeans(vectors, targetK, 80, seed);
    const genreToCluster = new Map<string, number>();

    for (let i = 0; i < embeddedCandidates.length; i++) {
      const item = embeddedCandidates[i];
      const cid = assignments[i] ?? 0;
      clusterByBookId.set(item.id, cid);
      const genreKey = item.book.primaryGenreLower?.trim();
      if (genreKey && !genreToCluster.has(genreKey)) {
        genreToCluster.set(genreKey, cid);
      }
    }

    let fallbackCluster = targetK;
    for (const item of candidates) {
      if (clusterByBookId.has(item.id)) {
        continue;
      }
      const genreKey = item.book.primaryGenreLower?.trim();
      if (genreKey && genreToCluster.has(genreKey)) {
        clusterByBookId.set(item.id, genreToCluster.get(genreKey)!);
      } else {
        const cid = fallbackCluster % Math.max(targetK + 2, 12);
        if (genreKey) {
          genreToCluster.set(genreKey, cid);
        }
        clusterByBookId.set(item.id, cid);
        fallbackCluster++;
      }
    }

    const distinctClusters = new Set(clusterByBookId.values()).size;
    return {
      clusterByBookId,
      totalClusters: distinctClusters,
      unitEmbeddingByBookId,
    };
  }

  // Strategy 3: Genre & Author taxonomic stratification
  const stratumMap = new Map<string, number>();
  for (const item of candidates) {
    const key =
      item.book.primaryGenreLower?.trim() ||
      item.book.primaryGenre?.trim().toLowerCase() ||
      item.book.author?.trim().toLowerCase() ||
      'general';
    let cid = stratumMap.get(key);
    if (cid === undefined) {
      cid = stratumMap.size;
      stratumMap.set(key, cid);
    }
    clusterByBookId.set(item.id, cid);
  }

  return {
    clusterByBookId,
    totalClusters: stratumMap.size,
    unitEmbeddingByBookId,
  };
}

function deterministicShuffle<Item>(
  items: readonly Item[],
  rng: () => number,
): Item[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function toHeroShowcaseItem(
  candidate: CandidateBookRecord,
  clusterId?: number,
): HeroShowcaseItem {
  const author = candidate.book.author?.trim();
  const publishedDate = candidate.book.publishedDate?.trim();
  const spineImageUrl = candidate.book.spineImageUrl?.trim();
  const pageCount = candidate.book.pageCount;
  const item: HeroShowcaseItem = {
    bookId: candidate.id,
    title: (candidate.book.title || 'Untitled').trim().slice(0, 300),
    coverUrl: candidate.upgradedCoverUrl,
    ...(spineImageUrl ? {spineImageUrl} : {}),
    ...(typeof pageCount === 'number' &&
    Number.isInteger(pageCount) &&
    pageCount >= 1
      ? {pageCount}
      : {}),
    accentHex: deriveBookAccentHex(
      `${candidate.book.title || ''}:${author || ''}`,
      candidate.book.primaryGenre ?? undefined,
    ),
  };
  if (author) {
    item.author = author.slice(0, 200);
  }
  if (publishedDate) {
    item.publishedDate = publishedDate.slice(0, 40);
  }
  if (clusterId !== undefined && clusterId >= 0) {
    item.clusterId = clusterId;
  }
  return item;
}

async function fetchBookDetailsMap(
  libRef: FirebaseFirestore.DocumentReference,
  bookIds: string[],
  libraryId: string,
): Promise<Map<string, StoredBookDetailsDoc>> {
  const detailsMap = new Map<string, StoredBookDetailsDoc>();
  if (bookIds.length === 0) {
    return detailsMap;
  }

  const db = getAdminDb();
  const detailsCol = libRef.collection('bookDetails');
  const chunkSize = 100;

  for (let start = 0; start < bookIds.length; start += chunkSize) {
    const slice = bookIds.slice(start, start + chunkSize);
    const refs = slice.map(id => detailsCol.doc(id));
    const snaps = await db.getAll(...refs);
    for (const snap of snaps) {
      if (!snap.exists) {
        continue;
      }
      const raw = (snap.data() || {}) as Record<string, unknown>;
      const parsed = bookDetailsDocConverter.fromFirestore(
        snap.id,
        raw,
        `/libraries/${libraryId}/bookDetails/${snap.id}`,
      );
      detailsMap.set(snap.id, parsed);
    }
  }

  return detailsMap;
}

function selectStratifiedCandidateSubset(
  allCandidates: CandidateBookRecord[],
  seed: number,
  maxCandidates = MAX_CURATION_CANDIDATES,
): CandidateBookRecord[] {
  if (allCandidates.length <= maxCandidates) {
    return allCandidates;
  }
  const rng = createSeededRng(seed);
  const byGenre = new Map<string, CandidateBookRecord[]>();
  for (const candidate of allCandidates) {
    const key = candidate.book.primaryGenreLower?.trim() || 'general';
    let list = byGenre.get(key);
    if (!list) {
      list = [];
      byGenre.set(key, list);
    }
    list.push(candidate);
  }

  const buckets = Array.from(byGenre.values()).map(list =>
    deterministicShuffle(list, rng),
  );
  const subset: CandidateBookRecord[] = [];
  let depth = 0;
  while (subset.length < maxCandidates) {
    let addedAny = false;
    for (const bucket of buckets) {
      if (depth < bucket.length) {
        subset.push(bucket[depth]);
        addedAny = true;
        if (subset.length >= maxCandidates) {
          break;
        }
      }
    }
    if (!addedAny) {
      break;
    }
    depth++;
  }
  return subset;
}

/**
 * Curates a semantically diverse, high-quality cover showcase for a library hero banner.
 * Uses embedding clusters (or genre strata when embeddings are absent), verifies image headers
 * and dimensions, and persists `heroConfig` onto `/libraries/{libraryId}`.
 */
export async function curateLibraryHero(
  libraryId: string,
  options?: CurateLibraryHeroOptions,
): Promise<CurateLibraryHeroResult> {
  if (libraryId.startsWith('virtual_')) {
    return {heroConfig: null, heroImageUrl: null, sampledThemes: []};
  }

  try {
    const db = getAdminDb();
    const libRef = db.collection('libraries').doc(libraryId);
    const libSnap = await libRef.get();

    if (!libSnap.exists) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `Library '${libraryId}' not found`,
      });
    }

    const storedLib = parseAndSelfHealLibrarySnapshot(
      libraryId,
      libSnap.data() ?? {},
      undefined,
      libRef,
    );

    const existingConfig = storedLib.heroConfig ?? null;
    const targetStyle: LibraryHeroStyle =
      options?.style ?? existingConfig?.style ?? 'vitsoe_rail';
    const targetItemCount = getTargetHeroItemCount(targetStyle);
    const maxCandidates =
      targetStyle === 'cover_mosaic'
        ? MAX_MOSAIC_CURATION_CANDIDATES
        : targetStyle === 'collector_spines'
          ? MAX_SPINE_CURATION_CANDIDATES
          : MAX_CURATION_CANDIDATES;
    const maxProbes =
      targetStyle === 'cover_mosaic'
        ? MAX_MOSAIC_VERIFICATION_PROBES
        : targetStyle === 'collector_spines'
          ? MAX_SPINE_VERIFICATION_PROBES
          : MAX_VERIFICATION_PROBES;

    const baseSeed = existingConfig?.seed ?? hashStringToSeed(libraryId);
    const seed =
      options?.seed !== undefined
        ? options.seed
        : options?.reshuffle
          ? targetStyle === 'archival_illustration'
            ? (baseSeed + 1) % 2147483647 || 1
            : (baseSeed + 7919 + (Date.now() % 99991)) % 2147483647 || 1
          : baseSeed;

    // Fast path for Studio Line Illustration: preserves existing curated items while
    // switching style / advancing the panoramic scene seed with zero external cover probes.
    if (targetStyle === 'archival_illustration') {
      const nowIso = new Date().toISOString();
      const heroConfig: LibraryHeroConfig = {
        style: 'archival_illustration',
        items: existingConfig?.items ?? [],
        ...(existingConfig?.totalClusters !== undefined
          ? {totalClusters: existingConfig.totalClusters}
          : {}),
        seed,
        updatedAt: nowIso,
      };

      const writePayload = {
        heroConfig,
        updatedAt: FieldValue.serverTimestamp(),
      };
      validateFirestoreWritePayload(
        storedLibraryDocSchema.partial(),
        writePayload,
        {
          entity: 'StoredLibraryDoc',
          documentPath: `/libraries/${libraryId}`,
          operation: 'update',
        },
      );
      await libRef.update(writePayload);
      LibraryMetadataCache.invalidate(libraryId);

      return {
        heroConfig,
        heroImageUrl: storedLib.heroImageUrl ?? null,
        sampledThemes: [],
      };
    }

    const booksSnap = await libRef.collection('books').get();
    const rawCandidates: CandidateBookRecord[] = [];

    for (const doc of booksSnap.docs) {
      const docId = doc.id || (doc.ref as {id?: string})?.id;
      if (!docId) {
        continue;
      }
      const parsedBook = bookDocConverter.fromFirestore(
        docId,
        doc.data() ?? {},
        `/libraries/${libraryId}/books/${docId}`,
        {skipSelfHeal: true},
      );
      const rawUrl =
        parsedBook.coverUrl?.trim() || parsedBook.coverUrlRaw?.trim() || '';
      const rawSpineUrl = parsedBook.spineImageUrl?.trim() || '';

      let upgradedCoverUrl = '';
      if (isSyntacticallyPlausibleCoverUrl(rawUrl)) {
        const candidateUrl = upgradeCatalogCoverUrl(rawUrl);
        if (isSyntacticallyPlausibleCoverUrl(candidateUrl)) {
          upgradedCoverUrl = candidateUrl;
        }
      }

      if (
        !upgradedCoverUrl &&
        targetStyle === 'collector_spines' &&
        (rawSpineUrl.startsWith('data:image/') ||
          isSyntacticallyPlausibleCoverUrl(rawSpineUrl))
      ) {
        upgradedCoverUrl = rawSpineUrl;
      }

      if (!upgradedCoverUrl) {
        continue;
      }

      rawCandidates.push({
        id: docId,
        book: parsedBook,
        upgradedCoverUrl,
      });
    }

    const candidatePool = selectStratifiedCandidateSubset(
      rawCandidates,
      seed,
      maxCandidates,
    );
    const detailsMap = await fetchBookDetailsMap(
      libRef,
      candidatePool.map(c => c.id),
      libraryId,
    );
    for (const candidate of candidatePool) {
      candidate.details = detailsMap.get(candidate.id);
    }

    const {clusterByBookId, totalClusters} = assignSemanticClusters(
      candidatePool,
      seed,
    );

    const rng = createSeededRng(seed);
    const previousBookIds = new Set(
      (existingConfig?.items ?? []).map(item => item.bookId),
    );

    // Build per-cluster queues with deterministic shuffle; when reshuffling, prioritize fresh books first
    const clusterBuckets = new Map<number, CandidateBookRecord[]>();
    for (const candidate of candidatePool) {
      const cid = clusterByBookId.get(candidate.id) ?? 0;
      let list = clusterBuckets.get(cid);
      if (!list) {
        list = [];
        clusterBuckets.set(cid, list);
      }
      list.push(candidate);
    }

    const orderedClusters = deterministicShuffle(
      Array.from(clusterBuckets.entries()),
      rng,
    ).sort((a, b) => b[1].length - a[1].length);

    const shuffledQueues = orderedClusters.map(([cid, members]) => {
      const shuffled = deterministicShuffle(members, rng);
      if (options?.reshuffle && candidatePool.length > targetItemCount) {
        const fresh = shuffled.filter(m => !previousBookIds.has(m.id));
        const seen = shuffled.filter(m => previousBookIds.has(m.id));
        return {cid, members: [...fresh, ...seen]};
      }
      return {cid, members: shuffled};
    });

    // Interleave candidates round-robin across clusters (pass 0: distinct authors; pass 1: remaining)
    const primaryOrder: CandidateBookRecord[] = [];
    const secondaryOrder: CandidateBookRecord[] = [];
    const seenAuthorsPass0 = new Set<string>();

    let maxQueueLen = 0;
    for (const q of shuffledQueues) {
      if (q.members.length > maxQueueLen) {
        maxQueueLen = q.members.length;
      }
    }

    for (let depth = 0; depth < maxQueueLen; depth++) {
      for (const q of shuffledQueues) {
        if (depth >= q.members.length) {
          continue;
        }
        const candidate = q.members[depth];
        const authorKey = candidate.book.author?.trim().toLowerCase() || '';
        if (!authorKey || !seenAuthorsPass0.has(authorKey)) {
          if (authorKey) {
            seenAuthorsPass0.add(authorKey);
          }
          primaryOrder.push(candidate);
        } else {
          secondaryOrder.push(candidate);
        }
      }
    }

    const interleavedCandidates = [...primaryOrder, ...secondaryOrder].slice(
      0,
      maxProbes,
    );
    const verifyFn: CoverQualityVerifier =
      options?.coverVerifier ?? (url => verifyHighQualityCoverUrl(url));

    const selectedItems: HeroShowcaseItem[] = [];
    const seenUrls = new Set<string>();
    for (
      let offset = 0;
      offset < interleavedCandidates.length &&
      selectedItems.length < targetItemCount;
      offset += VERIFICATION_CONCURRENCY
    ) {
      const batch = interleavedCandidates.slice(
        offset,
        offset + VERIFICATION_CONCURRENCY,
      );
      const verdicts = await Promise.all(
        batch.map(c =>
          c.upgradedCoverUrl.startsWith('data:image/')
            ? Promise.resolve(true)
            : verifyFn(c.upgradedCoverUrl),
        ),
      );

      for (let i = 0; i < batch.length; i++) {
        if (selectedItems.length >= targetItemCount) {
          break;
        }
        if (!verdicts[i]) {
          continue;
        }
        const winner = batch[i];
        if (seenUrls.has(winner.upgradedCoverUrl)) {
          continue;
        }
        seenUrls.add(winner.upgradedCoverUrl);
        selectedItems.push(
          toHeroShowcaseItem(winner, clusterByBookId.get(winner.id)),
        );
      }
    }

    const sampledThemes = Array.from(
      new Set(
        candidatePool
          .map(
            c =>
              c.details?.clusterCoordinates?.clusterName?.trim() ||
              c.book.primaryGenre?.trim() ||
              '',
          )
          .filter(Boolean),
      ),
    ).slice(0, 6);

    const nowIso = new Date().toISOString();
    const heroConfig: LibraryHeroConfig = {
      style: targetStyle,
      items: selectedItems,
      totalClusters,
      seed,
      updatedAt: nowIso,
    };

    const writePayload = {
      heroConfig,
      updatedAt: FieldValue.serverTimestamp(),
    };
    validateFirestoreWritePayload(
      storedLibraryDocSchema.partial(),
      writePayload,
      {
        entity: 'StoredLibraryDoc',
        documentPath: `/libraries/${libraryId}`,
        operation: 'update',
      },
    );
    await libRef.update(writePayload);
    LibraryMetadataCache.invalidate(libraryId);

    return {
      heroConfig,
      heroImageUrl: storedLib.heroImageUrl ?? null,
      sampledThemes,
    };
  } catch (err: unknown) {
    if (err instanceof TRPCError) {
      throw err;
    }
    const errMsg = formatFirestoreAdminError(err);
    console.error('[LibraryHeroCurator] Error curating library hero:', errMsg);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `Failed to curate library hero: ${errMsg}`,
    });
  }
}

/**
 * Evolves a library's living hero showcase when new books are added or covers arrive:
 * - Preserves `archival_illustration` without probing covers or rewriting Firestore.
 * - Open slots (`items.length < targetItemCount`): 100% immediate inclusion of verified high-quality covers.
 * - Unrepresented semantic cluster: 100% swap into the most redundantly represented cluster.
 * - Existing cluster: subtle ~15% (`SUBTLE_EVOLUTION_PROBABILITY`) swap chance.
 */
export async function evolveLibraryHeroOnBooksAdded(
  libraryId: string,
  addedBookIds: string[],
  options?: EvolveLibraryHeroOptions,
): Promise<{updated: boolean; heroConfig: LibraryHeroConfig | null}> {
  if (libraryId.startsWith('virtual_') || addedBookIds.length === 0) {
    return {updated: false, heroConfig: null};
  }

  const uniqueAddedIds = Array.from(new Set(addedBookIds.filter(Boolean)));
  if (uniqueAddedIds.length === 0) {
    return {updated: false, heroConfig: null};
  }

  const db = getAdminDb();
  const libRef = db.collection('libraries').doc(libraryId);
  const libSnap = await libRef.get();
  if (!libSnap.exists) {
    return {updated: false, heroConfig: null};
  }

  const storedLib = parseAndSelfHealLibrarySnapshot(
    libraryId,
    libSnap.data() ?? {},
    undefined,
    libRef,
  );

  // Preserve Studio Line Illustration without external cover probes or needless writes
  if (storedLib.heroConfig?.style === 'archival_illustration') {
    return {updated: false, heroConfig: storedLib.heroConfig};
  }

  if (!storedLib.heroConfig || storedLib.heroConfig.items.length === 0) {
    const curated = await curateLibraryHero(libraryId, {
      coverVerifier: options?.coverVerifier,
    });
    return {
      updated: Boolean(
        curated.heroConfig && curated.heroConfig.items.length > 0,
      ),
      heroConfig: curated.heroConfig,
    };
  }

  const currentConfig = storedLib.heroConfig;
  const targetItemCount = getTargetHeroItemCount(currentConfig.style);
  const existingBookIds = new Set(currentConfig.items.map(i => i.bookId));
  const candidateIds = uniqueAddedIds.filter(id => !existingBookIds.has(id));
  if (candidateIds.length === 0) {
    return {updated: false, heroConfig: currentConfig};
  }

  const booksCol = libRef.collection('books');
  const bookSnaps = await db.getAll(
    ...candidateIds.slice(0, 30).map(id => booksCol.doc(id)),
  );
  const addedCandidates: CandidateBookRecord[] = [];

  for (const snap of bookSnaps) {
    if (!snap.exists) {
      continue;
    }
    const parsedBook = bookDocConverter.fromFirestore(
      snap.id,
      snap.data() ?? {},
      `/libraries/${libraryId}/books/${snap.id}`,
      {skipSelfHeal: true},
    );
    const rawUrl =
      parsedBook.coverUrl?.trim() || parsedBook.coverUrlRaw?.trim() || '';
    const rawSpineUrl = parsedBook.spineImageUrl?.trim() || '';

    let upgradedCoverUrl = '';
    if (isSyntacticallyPlausibleCoverUrl(rawUrl)) {
      const candidateUrl = upgradeCatalogCoverUrl(rawUrl);
      if (isSyntacticallyPlausibleCoverUrl(candidateUrl)) {
        upgradedCoverUrl = candidateUrl;
      }
    }
    if (
      !upgradedCoverUrl &&
      currentConfig.style === 'collector_spines' &&
      (rawSpineUrl.startsWith('data:image/') ||
        isSyntacticallyPlausibleCoverUrl(rawSpineUrl))
    ) {
      upgradedCoverUrl = rawSpineUrl;
    }
    if (!upgradedCoverUrl) {
      continue;
    }

    addedCandidates.push({
      id: snap.id,
      book: parsedBook,
      upgradedCoverUrl,
    });
  }

  if (addedCandidates.length === 0) {
    return {updated: false, heroConfig: currentConfig};
  }

  const verifyFn: CoverQualityVerifier =
    options?.coverVerifier ?? (url => verifyHighQualityCoverUrl(url));
  const verdicts = await Promise.all(
    addedCandidates.map(c =>
      c.upgradedCoverUrl.startsWith('data:image/')
        ? Promise.resolve(true)
        : verifyFn(c.upgradedCoverUrl),
    ),
  );
  const verifiedAdded = addedCandidates.filter((_, idx) => verdicts[idx]);
  if (verifiedAdded.length === 0) {
    return {updated: false, heroConfig: currentConfig};
  }

  // Fetch details for showcased items + verified added books to evaluate semantic novelty
  const detailLookupIds = [
    ...currentConfig.items.map(i => i.bookId),
    ...verifiedAdded.map(c => c.id),
  ];
  const detailsMap = await fetchBookDetailsMap(
    libRef,
    detailLookupIds,
    libraryId,
  );
  for (const candidate of verifiedAdded) {
    candidate.details = detailsMap.get(candidate.id);
  }

  // Also fetch existing showcased book docs for genre comparison when embeddings are absent
  const existingBookSnaps = await db.getAll(
    ...currentConfig.items.map(i => booksCol.doc(i.bookId)),
  );
  const representedGenres = new Set<string>();
  const existingUnitEmbeddings: Array<{
    bookId: string;
    clusterId: number;
    vec: number[];
  }> = [];

  for (const snap of existingBookSnaps) {
    if (!snap.exists) {
      continue;
    }
    const parsed = bookDocConverter.fromFirestore(
      snap.id,
      snap.data() ?? {},
      `/libraries/${libraryId}/books/${snap.id}`,
      {skipSelfHeal: true},
    );
    if (parsed.primaryGenreLower) {
      representedGenres.add(parsed.primaryGenreLower.trim());
    }
  }

  for (const item of currentConfig.items) {
    const det = detailsMap.get(item.bookId);
    if (Array.isArray(det?.embedding) && det.embedding.length >= 2) {
      existingUnitEmbeddings.push({
        bookId: item.bookId,
        clusterId: item.clusterId ?? 0,
        vec: normalizeUnitVector(det.embedding),
      });
    }
  }

  const rng = options?.rng ?? Math.random;
  const nextItems = currentConfig.items.slice();
  const representedClusters = new Set<number>(
    nextItems.map((item, idx) => item.clusterId ?? idx),
  );
  let nextTotalClusters = Math.max(
    currentConfig.totalClusters ?? representedClusters.size,
    representedClusters.size,
  );
  let didMutate = false;

  for (const candidate of verifiedAdded) {
    if (nextItems.some(item => item.bookId === candidate.id)) {
      continue;
    }

    // Determine candidate's semantic cluster & whether it represents a brand-new cluster
    let candidateClusterId: number | undefined =
      candidate.details?.clusterCoordinates?.clusterId;
    let isNewCluster = false;

    if (
      typeof candidateClusterId === 'number' &&
      candidateClusterId >= 0 &&
      !representedClusters.has(candidateClusterId)
    ) {
      isNewCluster = true;
    } else if (
      candidateClusterId === undefined &&
      Array.isArray(candidate.details?.embedding) &&
      candidate.details.embedding.length >= 2 &&
      existingUnitEmbeddings.length > 0
    ) {
      const candidateVec = normalizeUnitVector(candidate.details.embedding);
      let bestSim = -1;
      let nearestCluster = 0;
      for (const existingEmb of existingUnitEmbeddings) {
        if (existingEmb.vec.length !== candidateVec.length) {
          continue;
        }
        const sim = cosineSimilarityUnit(candidateVec, existingEmb.vec);
        if (sim > bestSim) {
          bestSim = sim;
          nearestCluster = existingEmb.clusterId;
        }
      }
      if (bestSim >= 0 && bestSim < 0.58) {
        isNewCluster = true;
        candidateClusterId = nextTotalClusters;
      } else {
        candidateClusterId = nearestCluster;
      }
    } else if (candidateClusterId === undefined) {
      const genreKey = candidate.book.primaryGenreLower?.trim() || '';
      if (genreKey && !representedGenres.has(genreKey)) {
        isNewCluster = true;
        candidateClusterId = nextTotalClusters;
      } else {
        candidateClusterId =
          hashStringToSeed(genreKey || 'general') %
          Math.max(1, nextTotalClusters);
      }
    }

    if (nextItems.length < targetItemCount) {
      const showcaseItem = toHeroShowcaseItem(candidate, candidateClusterId);
      nextItems.push(showcaseItem);
      if (candidateClusterId !== undefined) {
        representedClusters.add(candidateClusterId);
      }
      if (isNewCluster) {
        nextTotalClusters++;
      }
      if (candidate.book.primaryGenreLower) {
        representedGenres.add(candidate.book.primaryGenreLower.trim());
      }
      didMutate = true;
      continue;
    }

    const shouldSwap = isNewCluster || rng() < SUBTLE_EVOLUTION_PROBABILITY;
    if (!shouldSwap) {
      continue;
    }

    // Evict from the most redundantly represented cluster so cluster diversity never degrades
    const clusterCounts = new Map<number, number[]>();
    for (let idx = 0; idx < nextItems.length; idx++) {
      const cid = nextItems[idx].clusterId ?? idx;
      let indices = clusterCounts.get(cid);
      if (!indices) {
        indices = [];
        clusterCounts.set(cid, indices);
      }
      indices.push(idx);
    }

    let targetClusterIndices: number[] = [];
    for (const indices of clusterCounts.values()) {
      if (indices.length > targetClusterIndices.length) {
        targetClusterIndices = indices;
      }
    }
    if (targetClusterIndices.length === 0) {
      targetClusterIndices = nextItems.map((_, idx) => idx);
    }

    const evictPosition =
      targetClusterIndices[Math.floor(rng() * targetClusterIndices.length)];
    nextItems[evictPosition] = toHeroShowcaseItem(
      candidate,
      candidateClusterId,
    );
    if (candidateClusterId !== undefined) {
      representedClusters.add(candidateClusterId);
    }
    if (isNewCluster) {
      nextTotalClusters++;
    }
    if (candidate.book.primaryGenreLower) {
      representedGenres.add(candidate.book.primaryGenreLower.trim());
    }
    didMutate = true;
  }

  if (!didMutate) {
    return {updated: false, heroConfig: currentConfig};
  }

  const nextConfig: LibraryHeroConfig = {
    style: currentConfig.style,
    items: nextItems,
    totalClusters: nextTotalClusters,
    seed: currentConfig.seed,
    updatedAt: new Date().toISOString(),
  };

  const writePayload = {
    heroConfig: nextConfig,
    updatedAt: FieldValue.serverTimestamp(),
  };
  validateFirestoreWritePayload(
    storedLibraryDocSchema.partial(),
    writePayload,
    {
      entity: 'StoredLibraryDoc',
      documentPath: `/libraries/${libraryId}`,
      operation: 'update',
    },
  );
  await libRef.update(writePayload);
  LibraryMetadataCache.invalidate(libraryId);

  return {updated: true, heroConfig: nextConfig};
}

/**
 * Self-heals `heroConfig` if any showcased book was deleted, merged away, or had its cover cleared.
 */
export async function healLibraryHeroOnBooksRemoved(
  libraryId: string,
  removedBookIds: string[],
  options?: {coverVerifier?: CoverQualityVerifier},
): Promise<{healed: boolean; heroConfig: LibraryHeroConfig | null}> {
  if (libraryId.startsWith('virtual_') || removedBookIds.length === 0) {
    return {healed: false, heroConfig: null};
  }

  const removedSet = new Set(removedBookIds);
  const db = getAdminDb();
  const snap = await db.collection('libraries').doc(libraryId).get();
  if (!snap.exists) {
    return {healed: false, heroConfig: null};
  }
  const storedLib = parseAndSelfHealLibrarySnapshot(
    libraryId,
    snap.data() ?? {},
  );
  const currentConfig: LibraryHeroConfig | null = storedLib.heroConfig ?? null;

  if (!currentConfig || currentConfig.items.length === 0) {
    return {healed: false, heroConfig: currentConfig ?? null};
  }

  const intersects = currentConfig.items.some(item =>
    removedSet.has(item.bookId),
  );
  if (!intersects) {
    return {healed: false, heroConfig: currentConfig};
  }

  const curated = await curateLibraryHero(libraryId, {
    style: currentConfig.style,
    seed: currentConfig.seed,
    coverVerifier: options?.coverVerifier,
  });
  return {healed: true, heroConfig: curated.heroConfig};
}

/**
 * Schedules non-blocking background hero showcase evolution or healing on book mutations.
 * Skipped automatically under unit-test runners (`process.env.VITEST`) unless explicitly forced,
 * keeping unrelated service unit tests deterministic and side-effect-free.
 */
export function scheduleLibraryHeroEvolution(
  task:
    | {kind: 'added'; libraryId: string; bookIds: string[]}
    | {kind: 'removed'; libraryId: string; bookIds: string[]}
    | {kind: 'curate'; libraryId: string},
  options?: {forceInTests?: boolean},
): void {
  if (process.env.VITEST && !options?.forceInTests) {
    return;
  }
  if (task.libraryId.startsWith('virtual_')) {
    return;
  }

  const run = async (): Promise<void> => {
    try {
      if (task.kind === 'added') {
        await evolveLibraryHeroOnBooksAdded(task.libraryId, task.bookIds);
      } else if (task.kind === 'removed') {
        await healLibraryHeroOnBooksRemoved(task.libraryId, task.bookIds);
      } else {
        await curateLibraryHero(task.libraryId);
      }
    } catch (err) {
      console.warn(
        `[LibraryHeroCurator] Background hero ${task.kind} skipped for ${task.libraryId}:`,
        formatFirestoreAdminError(err),
      );
    }
  };

  void run();
}
