import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const ORIGINAL_GLOBAL_FETCH = globalThis.fetch;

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

function expandIpv6ToWords(cleanIpv6: string): number[] | null {
  let normalized = cleanIpv6;
  // Convert trailing embedded IPv4 dotted quad (e.g. ::ffff:127.0.0.1, 64:ff9b::169.254.169.254)
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':');
    if (lastColon === -1) {
      return null;
    }
    const ipv4Part = normalized.slice(lastColon + 1);
    if (!net.isIPv4(ipv4Part)) {
      return null;
    }
    const octets = ipv4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  const parseSide = (side: string): number[] | null => {
    if (!side) {
      return [];
    }
    const segs = side.split(':');
    const out: number[] = [];
    for (const seg of segs) {
      if (!/^[0-9a-f]{1,4}$/i.test(seg)) {
        return null;
      }
      out.push(Number.parseInt(seg, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const words = parseSide(doubleColonParts[0]);
    return words && words.length === 8 ? words : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...Array.from({length: missing}, () => 0), ...right];
}

function wordsToIpv4String(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Returns true if the given IPv4 or IPv6 literal belongs to loopback, private RFC1918,
 * link-local / cloud metadata, CGNAT / Tailscale, ULA, NAT64, 6to4, Teredo, site-local,
 * IPv4-compatible/mapped/translated private, multicast, or reserved ranges.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const clean = stripIpv6BracketsAndZone(rawIp);
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (ipVersion === 6) {
    const words = expandIpv6ToWords(clean);
    if (!words) {
      return true;
    }
    const [w0, w1, w2, w3, w4, w5, w6, w7] = words;

    // Unspecified (::), loopback (::1), and deprecated IPv4-compatible (::/96)
    if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
      return true;
    }

    // IPv4-mapped (::ffff:0:0/96) — validate embedded IPv4
    if (
      w0 === 0 &&
      w1 === 0 &&
      w2 === 0 &&
      w3 === 0 &&
      w4 === 0 &&
      w5 === 0xffff
    ) {
      return isPrivateOrReservedIpv4(wordsToIpv4String(w6, w7));
    }

    // IPv4-translated (::ffff:0:0:0/96) — validate embedded IPv4
    if (
      w0 === 0 &&
      w1 === 0 &&
      w2 === 0 &&
      w3 === 0 &&
      w4 === 0xffff &&
      w5 === 0
    ) {
      return isPrivateOrReservedIpv4(wordsToIpv4String(w6, w7));
    }

    // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    if (w0 === 0x0064 && w1 === 0xff9b) {
      if (w2 === 0x0001) {
        return true;
      }
      if (w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
        return true;
      }
    }

    // Discard-only (100::/64)
    if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) {
      return true;
    }

    // Teredo (2001:0000::/32), Benchmarking (2001:2::/48), Documentation (2001:db8::/32)
    if (w0 === 0x2001) {
      if (w1 === 0x0000 || w1 === 0x0db8 || (w1 === 0x0002 && w2 === 0)) {
        return true;
      }
    }

    // 6to4 (2002::/16) — deprecated RFC 7526 and trivial SSRF bypass vector
    if (w0 === 0x2002) {
      return true;
    }

    if ((w0 & 0xfe00) === 0xfc00) {
      return true; // fc00::/7 ULA
    }
    if ((w0 & 0xffc0) === 0xfe80) {
      return true; // fe80::/10 link-local
    }
    if ((w0 & 0xffc0) === 0xfec0) {
      return true; // fec0::/10 deprecated site-local
    }
    if ((w0 & 0xff00) === 0xff00) {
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

async function resolveAndValidatePublicUrl(
  rawUrl: string,
  options?: {resolveHostIps?: (hostname: string) => Promise<string[]>},
): Promise<{url: URL; resolvedIps: string[]}> {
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
    return {url: parsed, resolvedIps: [host]};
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

  return {url: parsed, resolvedIps: addresses};
}

/**
 * Validates that a URL is HTTP(S), has no credentials, is not a local/metadata hostname,
 * and resolves exclusively to public routable IP addresses.
 */
export async function assertSafePublicUrl(
  rawUrl: string,
  options?: {resolveHostIps?: (hostname: string) => Promise<string[]>},
): Promise<URL> {
  const {url} = await resolveAndValidatePublicUrl(rawUrl, options);
  return url;
}

/**
 * Executes an HTTP(S) request with socket-level DNS pinning so the OS cannot perform
 * a second DNS lookup between SSRF validation and TCP connect (eliminating DNS rebinding TOCTOU).
 */
function fetchWithPinnedIp(
  parsedUrl: URL,
  pinnedIp: string,
  options: {
    method: 'GET' | 'HEAD';
    headers?: Record<string, string>;
    signal: AbortSignal;
  },
): Promise<Response> {
  const family = net.isIP(pinnedIp) === 6 ? 6 : 4;
  const isHttps = parsedUrl.protocol === 'https:';
  const transport = isHttps ? https : http;

  return new Promise<Response>((resolve, reject) => {
    const pinnedLookup: NonNullable<http.RequestOptions['lookup']> = (
      _hostname,
      lookupOpts,
      callback,
    ) => {
      if (typeof lookupOpts === 'object' && lookupOpts?.all) {
        callback(null, [{address: pinnedIp, family}]);
      } else {
        callback(null, pinnedIp, family);
      }
    };

    const req = transport.request(
      parsedUrl,
      {
        method: options.method,
        headers: options.headers,
        signal: options.signal,
        lookup: pinnedLookup,
        ...(isHttps ? {servername: parsedUrl.hostname} : {}),
      },
      incoming => {
        const status = incoming.statusCode ?? 502;
        const headers = new Headers();
        for (const [k, v] of Object.entries(incoming.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) {
              headers.append(k, item);
            }
          } else if (typeof v === 'string') {
            headers.set(k, v);
          }
        }

        const isBodyless =
          options.method === 'HEAD' ||
          status === 204 ||
          status === 205 ||
          status === 304;

        if (isBodyless) {
          incoming.resume();
          resolve(new Response(null, {status, headers}));
          return;
        }

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            incoming.on('data', (chunk: Buffer | string) => {
              const bytes =
                typeof chunk === 'string'
                  ? new TextEncoder().encode(chunk)
                  : new Uint8Array(
                      chunk.buffer,
                      chunk.byteOffset,
                      chunk.byteLength,
                    );
              controller.enqueue(bytes);
            });
            incoming.once('end', () => {
              try {
                controller.close();
              } catch {
                // Already cancelled/closed
              }
            });
            incoming.once('error', err => {
              try {
                controller.error(err);
              } catch {
                // Already closed
              }
            });
          },
          cancel() {
            incoming.destroy();
          },
        });

        resolve(new Response(stream, {status, headers}));
      },
    );

    req.once('error', reject);
    req.end();
  });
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
    let validated = await resolveAndValidatePublicUrl(rawUrl, {
      resolveHostIps: options.resolveHostIps,
    });
    let currentUrl = validated.url.toString();

    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response =
        globalThis.fetch !== ORIGINAL_GLOBAL_FETCH
          ? await fetch(currentUrl, {
              method,
              headers: options.headers,
              redirect: 'manual',
              signal: controller.signal,
            })
          : await fetchWithPinnedIp(validated.url, validated.resolvedIps[0], {
              method,
              headers: options.headers,
              signal: controller.signal,
            });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel?.().catch(() => undefined);
        if (!location || hop === maxRedirects) {
          throw new SsrfBlockedError(
            'Too many redirects or missing Location header',
          );
        }
        const nextResolved = new URL(location, currentUrl).toString();
        validated = await resolveAndValidatePublicUrl(nextResolved, {
          resolveHostIps: options.resolveHostIps,
        });
        currentUrl = validated.url.toString();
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
