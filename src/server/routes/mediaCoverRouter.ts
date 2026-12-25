import express from 'express';
import sharp from 'sharp';
import {
  type CoverProxyWidth,
  isProxyableCoverUrl,
  normalizeCoverProxyWidth,
} from '../../lib/coverProxy';
import {
  createRateLimiter,
  type RateLimitStore,
} from '../middleware/securityGateway';
import {
  parseHostnameSafely,
  safeFetchBoundedBytes,
  SsrfBlockedError,
} from '../services/network/safeImageFetch';

export interface MediaCoverFetchResponse {
  status: number;
  contentType: string | null;
  finalUrl: string;
  bytes: Uint8Array;
  exceededLimit: boolean;
}

export type MediaCoverFetchFn = (
  url: string,
) => Promise<MediaCoverFetchResponse>;

export interface MediaCoverRouterOptions {
  maxRequestsPerMinute?: number;
  rateLimitStore?: RateLimitStore;
  fetchImage?: MediaCoverFetchFn;
  maxCacheEntries?: number;
  maxCacheBytes?: number;
}

const DEFAULT_MAX_UPSTREAM_BYTES = 8 * 1024 * 1024;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 6_000;
const DEFAULT_MAX_CACHE_ENTRIES = 200;
const DEFAULT_MAX_CACHE_BYTES = 25 * 1024 * 1024;
const MAX_URL_LENGTH = 2048;

const ALLOWED_IMAGE_MIME_PREFIXES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/tiff',
  'image/bmp',
  'application/octet-stream',
];

function isAcceptableRasterContentType(contentType: string | null): boolean {
  if (!contentType) {
    return true;
  }
  const normalized = contentType.split(';')[0].trim().toLowerCase();
  if (
    !normalized ||
    normalized === 'image/svg+xml' ||
    normalized.startsWith('text/')
  ) {
    return false;
  }
  return ALLOWED_IMAGE_MIME_PREFIXES.some(prefix =>
    normalized.startsWith(prefix),
  );
}

async function defaultFetchCoverImage(
  url: string,
): Promise<MediaCoverFetchResponse> {
  const result = await safeFetchBoundedBytes(url, {
    method: 'GET',
    maxBytes: DEFAULT_MAX_UPSTREAM_BYTES,
    timeoutMs: DEFAULT_UPSTREAM_TIMEOUT_MS,
    maxRedirects: 3,
    headers: {
      Accept: 'image/webp,image/avif,image/jpeg,image/png,image/*;q=0.8',
      'User-Agent': 'BookishCoverProxy/1.0',
    },
  });
  return {
    status: result.response.status,
    contentType: result.response.headers.get('content-type'),
    finalUrl: result.finalUrl,
    bytes: result.bytes,
    exceededLimit: result.exceededLimit,
  };
}

class BoundedCoverLruCache {
  private readonly entries = new Map<string, Buffer>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly maxBytes: number,
  ) {}

  get(key: string): Buffer | undefined {
    const existing = this.entries.get(key);
    if (!existing) {
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, existing);
    return existing;
  }

  set(key: string, value: Buffer): void {
    if (value.byteLength > this.maxBytes || this.maxEntries <= 0) {
      return;
    }
    const previous = this.entries.get(key);
    if (previous) {
      this.totalBytes -= previous.byteLength;
      this.entries.delete(key);
    }
    while (
      this.entries.size >= this.maxEntries ||
      this.totalBytes + value.byteLength > this.maxBytes
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      const oldestVal = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldestVal) {
        this.totalBytes -= oldestVal.byteLength;
      }
    }
    this.entries.set(key, value);
    this.totalBytes += value.byteLength;
  }
}

async function transcodeCoverToWebp(
  bytes: Uint8Array,
  width: CoverProxyWidth,
): Promise<Buffer> {
  return sharp(Buffer.from(bytes), {
    limitInputPixels: 40_000_000,
    animated: false,
  })
    .rotate()
    .resize({
      width,
      withoutEnlargement: true,
    })
    .webp({quality: 82})
    .toBuffer();
}

function setImmutableCoverHeaders(
  res: express.Response,
  cacheStatus: 'HIT' | 'MISS',
): void {
  res.set({
    'Content-Type': 'image/webp',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    Vary: 'Accept',
    'X-Content-Type-Options': 'nosniff',
    'X-Cover-Cache': cacheStatus,
  });
}

/**
 * Same-origin SSRF-hardened cover resizing proxy (`GET /api/media/cover?url=...&w=160|320|640`).
 * Transcodes allowlisted external book covers into compact WebP with CORS and 1-year
 * immutable cache headers so Service Worker CacheStorage stores real non-opaque entries
 * and `<canvas>` surfaces never hit CORS retry double-fetches.
 */
export function createMediaCoverRouter(
  options: MediaCoverRouterOptions = {},
): express.Router {
  const router = express.Router();
  const fetchImage = options.fetchImage ?? defaultFetchCoverImage;
  const cache = new BoundedCoverLruCache(
    options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES,
    options.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES,
  );
  const inFlight = new Map<
    string,
    Promise<{status: number; buffer?: Buffer; error?: string}>
  >();

  const coverRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.maxRequestsPerMinute ?? 600,
    keyPrefix: 'media-cover',
    store: options.rateLimitStore,
  });

  router.get('/api/media/cover', coverRateLimiter, (req, res, next) => {
    void (async () => {
      const rawUrl =
        typeof req.query.url === 'string' ? req.query.url.trim() : '';
      if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) {
        res
          .status(400)
          .set('Cache-Control', 'no-store')
          .json({error: 'Missing or invalid cover url parameter'});
        return;
      }

      const parsedHost = parseHostnameSafely(rawUrl);
      if (!parsedHost) {
        res
          .status(400)
          .set('Cache-Control', 'no-store')
          .json({error: 'Invalid cover url'});
        return;
      }

      if (!isProxyableCoverUrl(rawUrl)) {
        res
          .status(403)
          .set('Cache-Control', 'no-store')
          .json({error: 'Cover host is not allowlisted'});
        return;
      }

      const width = normalizeCoverProxyWidth(req.query.w);
      if (width === null) {
        res
          .status(400)
          .set('Cache-Control', 'no-store')
          .json({error: 'Invalid width parameter'});
        return;
      }

      const cacheKey = `${rawUrl}|${width}`;
      const cached = cache.get(cacheKey);
      if (cached) {
        setImmutableCoverHeaders(res, 'HIT');
        res.status(200).send(cached);
        return;
      }

      let pending = inFlight.get(cacheKey);
      if (!pending) {
        pending = (async (): Promise<{
          status: number;
          buffer?: Buffer;
          error?: string;
        }> => {
          let fetched: MediaCoverFetchResponse;
          try {
            fetched = await fetchImage(rawUrl);
          } catch (err) {
            if (err instanceof SsrfBlockedError) {
              return {status: 403, error: 'Blocked cover target'};
            }
            return {status: 502, error: 'Failed to fetch upstream cover image'};
          }

          if (fetched.finalUrl && !isProxyableCoverUrl(fetched.finalUrl)) {
            return {
              status: 403,
              error: 'Cover redirect target is not allowlisted',
            };
          }

          if (fetched.exceededLimit) {
            return {
              status: 413,
              error: 'Upstream cover exceeds maximum allowed size',
            };
          }

          if (fetched.status < 200 || fetched.status >= 300) {
            return {
              status: fetched.status === 404 ? 404 : 502,
              error: 'Upstream cover unavailable',
            };
          }

          if (!isAcceptableRasterContentType(fetched.contentType)) {
            return {
              status: 415,
              error: 'Unsupported upstream cover media type',
            };
          }

          if (fetched.bytes.byteLength === 0) {
            return {status: 502, error: 'Empty upstream cover image'};
          }

          try {
            const webpBuffer = await transcodeCoverToWebp(fetched.bytes, width);
            cache.set(cacheKey, webpBuffer);
            return {status: 200, buffer: webpBuffer};
          } catch {
            return {
              status: 415,
              error: 'Unable to decode upstream cover image',
            };
          }
        })().finally(() => {
          inFlight.delete(cacheKey);
        });
        inFlight.set(cacheKey, pending);
      }

      const outcome = await pending;
      if (outcome.status === 200 && outcome.buffer) {
        setImmutableCoverHeaders(res, 'MISS');
        res.status(200).send(outcome.buffer);
        return;
      }

      res
        .status(outcome.status)
        .set('Cache-Control', 'no-store')
        .json({error: outcome.error || 'Cover proxy error'});
    })().catch(next);
  });

  return router;
}
