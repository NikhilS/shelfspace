import dns from 'node:dns';
import net from 'node:net';

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

const TRUSTED_GOOGLE_BOOKS_HOSTS: readonly string[] = [
  'books.google.com',
  'books.googleusercontent.com',
];

const TRUSTED_AUDITABLE_COVER_HOSTS: readonly string[] = [
  ...TRUSTED_GOOGLE_BOOKS_HOSTS,
  'images.randomhouse.com',
  'covers.openlibrary.org',
];

function stripIpv6BracketsAndZone(raw: string): string {
  let clean = raw.trim().toLowerCase();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  return clean;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (
    parts.length !== 4 ||
    parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)
  ) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) {
    return true; // 0.0.0.0/8 ("this network")
  }
  if (a === 10) {
    return true; // 10.0.0.0/8 RFC1918
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true; // 100.64.0.0/10 CGNAT / Tailscale
  }
  if (a === 127) {
    return true; // 127.0.0.0/8 loopback
  }
  if (a === 169 && b === 254) {
    return true; // 169.254.0.0/16 link-local & cloud metadata
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true; // 172.16.0.0/12 RFC1918
  }
  if (a === 192 && b === 168) {
    return true; // 192.168.0.0/16 RFC1918
  }
  if (a === 192 && b === 0 && parts[2] === 0) {
    return true; // 192.0.0.0/24 IETF protocol assignments
  }
  if (a === 198 && (b === 18 || b === 19)) {
    return true; // 198.18.0.0/15 benchmarking
  }
  if (a >= 224) {
    return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  }
  return false;
}

function parseMappedIpv4FromIpv6(cleanIpv6: string): string | null {
  if (!cleanIpv6.startsWith('::ffff:')) {
    return null;
  }
  const suffix = cleanIpv6.slice('::ffff:'.length);
  if (net.isIPv4(suffix)) {
    return suffix;
  }
  // URL parser canonicalizes ::ffff:127.0.0.1 into ::ffff:7f00:1
  const hexParts = suffix.split(':');
  if (hexParts.length === 2) {
    const hi = Number.parseInt(hexParts[0], 16);
    const lo = Number.parseInt(hexParts[1], 16);
    if (
      Number.isInteger(hi) &&
      Number.isInteger(lo) &&
      hi >= 0 &&
      hi <= 0xffff &&
      lo >= 0 &&
      lo <= 0xffff
    ) {
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return null;
}

/**
 * Returns true if the given IPv4 or IPv6 literal belongs to loopback, private RFC1918,
 * link-local / cloud metadata, CGNAT / Tailscale, ULA, multicast, or reserved ranges.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = stripIpv6BracketsAndZone(rawIp);
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (ipVersion === 6) {
    if (clean === '::' || clean === '::1') {
      return true;
    }
    const mappedIpv4 = parseMappedIpv4FromIpv6(clean);
    if (mappedIpv4) {
      return isPrivateOrReservedIpv4(mappedIpv4);
    }
    // Expand first hextet to check ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    const firstSegment = clean.split(':')[0] || '0';
    const firstWord = Number.parseInt(firstSegment, 16);
    if (Number.isNaN(firstWord)) {
      return true;
    }
    if ((firstWord & 0xfe00) === 0xfc00) {
      return true; // fc00::/7 ULA
    }
    if ((firstWord & 0xffc0) === 0xfe80) {
      return true; // fe80::/10 link-local
    }
    if ((firstWord & 0xff00) === 0xff00) {
      return true; // ff00::/8 multicast
    }
    return false;
  }
  // Unparseable IP strings fail closed
  return true;
}

/**
 * Safely parses an HTTP(S) URL and extracts its normalized lowercase hostname
 * (without brackets or trailing dot). Rejects URLs with embedded credentials.
 */
export function parseHostnameSafely(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const host = stripIpv6BracketsAndZone(parsed.hostname).replace(/\.+$/, '');
    return host || null;
  } catch {
    return null;
  }
}

function matchesHostAllowlist(
  hostname: string,
  allowedHosts: readonly string[],
): boolean {
  return allowedHosts.some(
    allowed => hostname === allowed || hostname.endsWith(`.${allowed}`),
  );
}

/**
 * Strictly checks whether a URL's parsed hostname belongs to Google Books cover CDNs.
 * Never performs substring matching across query strings or paths.
 */
export function isGoogleBooksCoverHost(rawUrl: unknown): boolean {
  const host = parseHostnameSafely(rawUrl);
  if (!host) {
    return false;
  }
  return matchesHostAllowlist(host, TRUSTED_GOOGLE_BOOKS_HOSTS);
}

/**
 * Strictly checks whether a URL's parsed hostname belongs to verifiable catalog cover CDNs.
 */
export function isTrustedAuditableCoverHost(rawUrl: unknown): boolean {
  const host = parseHostnameSafely(rawUrl);
  if (!host) {
    return false;
  }
  return matchesHostAllowlist(host, TRUSTED_AUDITABLE_COVER_HOSTS);
}

async function defaultResolveHostIps(hostname: string): Promise<string[]> {
  const records = await dns.promises.lookup(hostname, {all: true});
  return records.map(r => r.address);
}

export const safeImageFetchInternals = {
  resolveHostIps: defaultResolveHostIps,
};

function isBlockedHostnameLiteral(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === 'metadata' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  );
}

/**
 * Validates that a URL is HTTP(S), has no credentials, is not a local/metadata hostname,
 * and resolves exclusively to public routable IP addresses.
 */
export async function assertSafePublicUrl(
  rawUrl: string,
  options?: {resolveHostIps?: (hostname: string) => Promise<string[]>},
): Promise<URL> {
  const host = parseHostnameSafely(rawUrl);
  if (!host) {
    throw new SsrfBlockedError(
      'Invalid or disallowed URL protocol/credentials',
    );
  }
  if (isBlockedHostnameLiteral(host)) {
    throw new SsrfBlockedError(`Blocked internal hostname: ${host}`);
  }

  const parsed = new URL(rawUrl.trim());
  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new SsrfBlockedError(`Blocked private/reserved IP target: ${host}`);
    }
    return parsed;
  }

  const resolver =
    options?.resolveHostIps ?? safeImageFetchInternals.resolveHostIps;
  let addresses: string[];
  try {
    addresses = await resolver(host);
  } catch {
    throw new SsrfBlockedError(`Failed to resolve DNS for host: ${host}`);
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new SsrfBlockedError(`No DNS records resolved for host: ${host}`);
  }

  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr)) {
      throw new SsrfBlockedError(
        `Host '${host}' resolved to private/reserved IP '${addr}'`,
      );
    }
  }

  return parsed;
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes: number;
  maxRedirects?: number;
  /**
   * When true, stops streaming cleanly at `maxBytes` and returns the prefix (`truncated: true`).
   * When false (default), marks `exceededLimit: true` and discards the payload if stream > `maxBytes`.
   */
  stopAtMaxBytes?: boolean;
  signal?: AbortSignal;
  resolveHostIps?: (hostname: string) => Promise<string[]>;
}

export interface SafeFetchResult {
  response: Response;
  finalUrl: string;
  bytes: Uint8Array;
  truncated: boolean;
  exceededLimit: boolean;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function readStreamWithCap(
  response: Response,
  maxBytes: number,
  stopAtMaxBytes: boolean,
): Promise<{bytes: Uint8Array; truncated: boolean; exceededLimit: boolean}> {
  if (maxBytes <= 0) {
    return {bytes: new Uint8Array(0), truncated: false, exceededLimit: false};
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    let truncated = false;
    let exceededLimit = false;

    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) {
          break;
        }
        if (!value || value.byteLength === 0) {
          continue;
        }
        if (total + value.byteLength > maxBytes) {
          if (stopAtMaxBytes) {
            const remaining = maxBytes - total;
            if (remaining > 0) {
              chunks.push(value.subarray(0, remaining));
              total += remaining;
            }
            truncated = true;
            await reader.cancel().catch(() => undefined);
            break;
          } else {
            exceededLimit = true;
            await reader.cancel().catch(() => undefined);
            return {
              bytes: new Uint8Array(0),
              truncated: false,
              exceededLimit: true,
            };
          }
        }
        chunks.push(value);
        total += value.byteLength;
        if (stopAtMaxBytes && total >= maxBytes) {
          truncated = true;
          await reader.cancel().catch(() => undefined);
          break;
        }
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {bytes: merged, truncated, exceededLimit};
  }

  // Fallback for mocked Response objects without ReadableStream body
  if (typeof response.arrayBuffer === 'function') {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      if (stopAtMaxBytes) {
        return {
          bytes: buf.subarray(0, maxBytes),
          truncated: true,
          exceededLimit: false,
        };
      }
      return {
        bytes: new Uint8Array(0),
        truncated: false,
        exceededLimit: true,
      };
    }
    return {bytes: buf, truncated: false, exceededLimit: false};
  }

  return {bytes: new Uint8Array(0), truncated: false, exceededLimit: false};
}

/**
 * SSRF-safe bounded outbound HTTP fetcher.
 * Re-validates DNS and IP safety across every manual redirect hop and enforces a
 * strict streaming byte cap so hostile targets cannot exhaust heap memory or pivot to internal IPs.
 */
export async function safeFetchBoundedBytes(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 3000;
  const method = options.method ?? 'GET';
  const stopAtMaxBytes = options.stopAtMaxBytes ?? false;

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onParentAbort, {once: true});
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = (
      await assertSafePublicUrl(rawUrl, {
        resolveHostIps: options.resolveHostIps,
      })
    ).toString();

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response = await fetch(currentUrl, {
        method,
        headers: options.headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        if (!location || hop === maxRedirects) {
          throw new SsrfBlockedError(
            'Too many redirects or missing Location header',
          );
        }
        const nextResolved = new URL(location, currentUrl).toString();
        currentUrl = (
          await assertSafePublicUrl(nextResolved, {
            resolveHostIps: options.resolveHostIps,
          })
        ).toString();
        continue;
      }

      if (method === 'HEAD') {
        return {
          response,
          finalUrl: currentUrl,
          bytes: new Uint8Array(0),
          truncated: false,
          exceededLimit: false,
        };
      }

      const contentLengthRaw = response.headers?.get?.('content-length');
      if (!stopAtMaxBytes && contentLengthRaw) {
        const declared = Number(contentLengthRaw);
        if (Number.isFinite(declared) && declared > options.maxBytes) {
          await response.body?.cancel?.().catch(() => undefined);
          return {
            response,
            finalUrl: currentUrl,
            bytes: new Uint8Array(0),
            truncated: false,
            exceededLimit: true,
          };
        }
      }

      const {bytes, truncated, exceededLimit} = await readStreamWithCap(
        response,
        options.maxBytes,
        stopAtMaxBytes,
      );
      return {
        response,
        finalUrl: currentUrl,
        bytes,
        truncated,
        exceededLimit,
      };
    }

    throw new SsrfBlockedError('Exceeded maximum redirects');
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  }
}
