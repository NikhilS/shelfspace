// @vitest-environment node
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  assertSafePublicUrl,
  isGoogleBooksCoverHost,
  isPrivateOrReservedIp,
  isTrustedAuditableCoverHost,
  safeFetchBoundedBytes,
  SsrfBlockedError,
} from './safeImageFetch';
import {isBlockedProductionArtifactPath} from '../../productionStatic';

describe('safeImageFetch — SSRF guard, hostname parser & streaming byte caps', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks loopback, RFC1918, cloud metadata, Tailscale CGNAT, ULA, and mapped IPv6 ranges', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.12.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('100.127.255.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:a9fe:a9fe')).toBe(true);
    // Expanded non-canonical IPv6, IPv4-compatible, IPv4-translated, NAT64, 6to4, Teredo, site-local, discard
    expect(isPrivateOrReservedIp('0:0:0:0:0:0:0:1')).toBe(true);
    expect(isPrivateOrReservedIp('0:0:0:0:0:ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:0:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('64:ff9b::169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('64:ff9b:1::1')).toBe(true);
    expect(isPrivateOrReservedIp('2002:7f00:0001::1')).toBe(true);
    expect(isPrivateOrReservedIp('2001:0::1')).toBe(true);
    expect(isPrivateOrReservedIp('fec0::1')).toBe(true);
    expect(isPrivateOrReservedIp('100::1')).toBe(true);

    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('142.250.80.46')).toBe(false);
    expect(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(
      false,
    );
  });

  it('blocks percent-encoded and malformed production artifact paths', () => {
    expect(isBlockedProductionArtifactPath('/%73erver.cjs')).toBe(true);
    expect(isBlockedProductionArtifactPath('/server.cjs.ma%70')).toBe(true);
    expect(isBlockedProductionArtifactPath('/%ZZbad')).toBe(true);
    expect(isBlockedProductionArtifactPath('/assets/index-abc.js')).toBe(false);
  });

  it('rejects substring host bypasses in cover CDN host checks', () => {
    expect(
      isTrustedAuditableCoverHost(
        'https://books.google.com/books/content?id=1',
      ),
    ).toBe(true);
    expect(
      isTrustedAuditableCoverHost(
        'https://covers.openlibrary.org/b/id/123-L.jpg',
      ),
    ).toBe(true);
    expect(
      isGoogleBooksCoverHost('https://books.googleusercontent.com/cover.jpg'),
    ).toBe(true);

    // Substring bypass attempts must fail
    expect(
      isTrustedAuditableCoverHost(
        'http://127.0.0.1:8080/leak?ref=books.google.com',
      ),
    ).toBe(false);
    expect(
      isTrustedAuditableCoverHost(
        'https://evil-books.google.com.attacker.tld/cover.jpg',
      ),
    ).toBe(false);
    expect(
      isGoogleBooksCoverHost('https://user:pass@books.google.com/cover.jpg'),
    ).toBe(false);
    expect(isTrustedAuditableCoverHost('file:///etc/passwd')).toBe(false);
  });

  it('blocks internal hostnames, private IP literals, and DNS rebinding to metadata/Tailscale IPs', async () => {
    await expect(
      assertSafePublicUrl('http://169.254.169.254/computeMetadata/v1/'),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafePublicUrl(
        'http://metadata.google.internal/computeMetadata/v1/',
      ),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafePublicUrl('http://100.80.1.2:3000/secret'),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafePublicUrl('https://rebind.example/img.jpg', {
        resolveHostIps: async () => ['93.184.216.34', '127.0.0.1'],
      }),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafePublicUrl('https://nxdomain.example/img.jpg', {
        resolveHostIps: async () => {
          throw new Error('ENOTFOUND');
        },
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('blocks 302 redirects to private/metadata IPs', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: {location: 'http://169.254.169.254/latest/meta-data/'},
      }),
    );

    await expect(
      safeFetchBoundedBytes('https://public-cdn.example/cover.jpg', {
        maxBytes: 1024,
        resolveHostIps: async () => ['93.184.216.34'],
      }),
    ).rejects.toThrow(SsrfBlockedError);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('streams response bodies and cancels oversized streams at maxBytes', async () => {
    let chunksSent = 0;
    let streamCancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksSent += 1;
        controller.enqueue(new Uint8Array(256).fill(65));
        if (chunksSent >= 100) {
          controller.close();
        }
      },
      cancel() {
        streamCancelled = true;
      },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: {'content-type': 'image/jpeg'},
      }),
    );

    const result = await safeFetchBoundedBytes(
      'https://public-cdn.example/huge.jpg',
      {
        maxBytes: 512,
        stopAtMaxBytes: false,
        resolveHostIps: async () => ['93.184.216.34'],
      },
    );

    expect(result.exceededLimit).toBe(true);
    expect(result.bytes.byteLength).toBe(0);
    expect(streamCancelled).toBe(true);
    expect(chunksSent).toBeLessThan(10);
  });
});
