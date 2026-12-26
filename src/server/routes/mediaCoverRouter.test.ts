// @vitest-environment node
import {describe, it, expect, vi, beforeEach, afterEach} from 'vitest';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import sharp from 'sharp';
import {
  buildResponsiveCoverSrcSet,
  buildResponsiveCoverUrl,
  getCoverVariantSizing,
  isProxyableCoverUrl,
  normalizeCoverProxyWidth,
} from '../../lib/coverProxy';
import {createApiApp} from '../createApiApp';
import {SsrfBlockedError} from '../services/network/safeImageFetch';
import type {MediaCoverFetchFn} from './mediaCoverRouter';

interface RunningServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(app: http.RequestListener): Promise<RunningServer> {
  const server = http.createServer(app);
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close(err => (err ? reject(err) : resolve()));
      }),
  };
}

describe('coverProxy URL helpers', () => {
  it('allows only allowlisted external HTTP(S) cover hosts without credentials', () => {
    expect(
      isProxyableCoverUrl(
        'https://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1',
      ),
    ).toBe(true);
    expect(
      isProxyableCoverUrl('https://books.googleusercontent.com/cover.jpg'),
    ).toBe(true);
    expect(
      isProxyableCoverUrl('https://covers.openlibrary.org/b/isbn/123-L.jpg'),
    ).toBe(true);
    expect(
      isProxyableCoverUrl(
        'https://firebasestorage.googleapis.com/v0/b/my-bucket/o/libraries%2Flib-1%2Fspines%2Fb1.webp?alt=media',
      ),
    ).toBe(true);
    expect(
      isProxyableCoverUrl('https://evil.example.com/books.google.com'),
    ).toBe(false);
    expect(
      isProxyableCoverUrl('https://user:pass@books.google.com/cover.jpg'),
    ).toBe(false);
    expect(isProxyableCoverUrl('data:image/webp;base64,AAAA')).toBe(false);
    expect(isProxyableCoverUrl('/api/media/cover?url=foo')).toBe(false);
    expect(isProxyableCoverUrl('javascript:alert(1)')).toBe(false);
  });

  it('normalizes proxy widths to 160 | 320 | 640 and rejects invalid values', () => {
    expect(normalizeCoverProxyWidth(undefined)).toBe(320);
    expect(normalizeCoverProxyWidth('120')).toBe(160);
    expect(normalizeCoverProxyWidth('160')).toBe(160);
    expect(normalizeCoverProxyWidth('240')).toBe(320);
    expect(normalizeCoverProxyWidth('320')).toBe(320);
    expect(normalizeCoverProxyWidth('640')).toBe(640);
    expect(normalizeCoverProxyWidth('2048')).toBe(640);
    expect(normalizeCoverProxyWidth('0')).toBeNull();
    expect(normalizeCoverProxyWidth('-50')).toBeNull();
    expect(normalizeCoverProxyWidth('wide')).toBeNull();
  });

  it('builds responsive URLs and srcSet for allowlisted hosts while passing others through', () => {
    const googleUrl = 'https://books.google.com/books/content?id=123';
    expect(buildResponsiveCoverUrl(googleUrl, 160)).toBe(
      `/api/media/cover?url=${encodeURIComponent(googleUrl)}&w=160`,
    );
    expect(buildResponsiveCoverSrcSet(googleUrl, [160, 320])).toBe(
      `/api/media/cover?url=${encodeURIComponent(googleUrl)}&w=160 160w, /api/media/cover?url=${encodeURIComponent(googleUrl)}&w=320 320w`,
    );

    const nonAllowlisted = 'https://covers.example.com/book.jpg';
    expect(buildResponsiveCoverUrl(nonAllowlisted, 320)).toBe(nonAllowlisted);
    expect(buildResponsiveCoverSrcSet(nonAllowlisted)).toBeUndefined();

    expect(getCoverVariantSizing('detail').defaultWidth).toBe(640);
    expect(getCoverVariantSizing('micro').defaultWidth).toBe(160);
  });
});

describe('GET /api/media/cover', () => {
  let running: RunningServer | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    if (running) {
      await running.close();
      running = null;
    }
  });

  it('rejects missing URLs (400), invalid widths (400), non-allowlisted hosts (403), SSRF blocks (403), and SVG/oversized responses', async () => {
    const fetchMock = vi.fn<MediaCoverFetchFn>(async url => {
      if (url.includes('ssrf-blocked')) {
        throw new SsrfBlockedError('Blocked private IP');
      }
      if (url.includes('bad-redirect')) {
        return {
          status: 200,
          contentType: 'image/jpeg',
          finalUrl: 'https://untrusted.example.com/cover.jpg',
          bytes: new Uint8Array([1, 2, 3]),
          exceededLimit: false,
        };
      }
      if (url.includes('too-big')) {
        return {
          status: 200,
          contentType: 'image/jpeg',
          finalUrl: url,
          bytes: new Uint8Array(0),
          exceededLimit: true,
        };
      }
      return {
        status: 200,
        contentType: 'image/svg+xml',
        finalUrl: url,
        bytes: new TextEncoder().encode('<svg></svg>'),
        exceededLimit: false,
      };
    });

    const app = createApiApp({
      isProd: true,
      mediaCoverFetchImage: fetchMock,
    });
    running = await startServer(app);

    const missing = await fetch(`${running.baseUrl}/api/media/cover`);
    expect(missing.status).toBe(400);

    const badWidth = await fetch(
      `${running.baseUrl}/api/media/cover?url=${encodeURIComponent('https://books.google.com/cover.jpg')}&w=abc`,
    );
    expect(badWidth.status).toBe(400);

    const disallowedHost = await fetch(
      `${running.baseUrl}/api/media/cover?url=${encodeURIComponent('https://evil.example.com/cover.jpg')}&w=320`,
    );
    expect(disallowedHost.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    const ssrf = await fetch(
      `${running.baseUrl}/api/media/cover?url=${encodeURIComponent('https://books.google.com/ssrf-blocked.jpg')}&w=320`,
    );
    expect(ssrf.status).toBe(403);

    const badRedirect = await fetch(
      `${running.baseUrl}/api/media/cover?url=${encodeURIComponent('https://covers.openlibrary.org/bad-redirect.jpg')}&w=320`,
    );
    expect(badRedirect.status).toBe(403);

    const oversized = await fetch(
      `${running.baseUrl}/api/media/cover?url=${encodeURIComponent('https://books.google.com/too-big.jpg')}&w=320`,
    );
    expect(oversized.status).toBe(413);

    const svgRes = await fetch(
      `${running.baseUrl}/api/media/cover?url=${encodeURIComponent('https://books.google.com/vector.svg')}&w=320`,
    );
    expect(svgRes.status).toBe(415);
  });

  it('transcodes allowlisted raster covers to resized WebP with immutable CORS headers and serves LRU cache hits without re-fetching', async () => {
    const samplePng = await sharp({
      create: {
        width: 600,
        height: 900,
        channels: 3,
        background: {r: 140, g: 59, b: 43},
      },
    })
      .png()
      .toBuffer();

    const fetchMock = vi.fn<MediaCoverFetchFn>(async url => ({
      status: 200,
      contentType: 'image/png',
      finalUrl: url,
      bytes: new Uint8Array(samplePng),
      exceededLimit: false,
    }));

    const app = createApiApp({
      isProd: true,
      mediaCoverFetchImage: fetchMock,
    });
    running = await startServer(app);

    const targetUrl = 'https://books.google.com/books/content?id=dune1965';
    const proxyEndpoint = `${running.baseUrl}/api/media/cover?url=${encodeURIComponent(targetUrl)}&w=160`;

    // First fetch -> MISS, resized to 160w WebP, uncompressed binary
    const firstRes = await fetch(proxyEndpoint, {
      headers: {'Accept-Encoding': 'gzip'},
    });
    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get('content-type')).toBe('image/webp');
    expect(firstRes.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(firstRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(firstRes.headers.get('cross-origin-resource-policy')).toBe(
      'cross-origin',
    );
    expect(firstRes.headers.get('x-cover-cache')).toBe('MISS');
    expect(firstRes.headers.get('content-encoding')).toBeNull();

    const webpBuf = Buffer.from(await firstRes.arrayBuffer());
    const meta = await sharp(webpBuf).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(160);
    expect(meta.height).toBe(240);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second fetch -> HIT from LRU cache, 0 additional upstream fetches
    const secondRes = await fetch(proxyEndpoint);
    expect(secondRes.status).toBe(200);
    expect(secondRes.headers.get('x-cover-cache')).toBe('HIT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
