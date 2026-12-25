import type express from 'express';

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const SENSITIVE_QUERY_PARAM_REGEX =
  /([?&](?:token|key|api_key|access_token|refresh_token|client_secret|code|code_verifier|secret|authorization)=)([^&#\s]*)/gi;

function stripControlCharacters(str: string, replacement = ''): string {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (replacement && !out.endsWith(replacement)) {
        out += replacement;
      }
    } else {
      out += str[i];
    }
  }
  return out;
}

/**
 * Redacts sensitive query string parameters (e.g. ?token=eyJ...) and strips control characters
 * before writing URLs to server access logs.
 */
export function redactUrlForLog(rawUrl: string): string {
  if (!rawUrl) {
    return '';
  }
  return stripControlCharacters(rawUrl, '').replace(
    SENSITIVE_QUERY_PARAM_REGEX,
    '$1[REDACTED]',
  );
}

/**
 * Sanitizes untrusted client strings before writing to server logs.
 * Strips CR/LF, null bytes, and ANSI escape sequences, and truncates to maxLength.
 */
export function sanitizeLogField(input: unknown, maxLength = 1000): string {
  if (input === null || input === undefined) {
    return '';
  }
  const raw = typeof input === 'string' ? input : JSON.stringify(input);
  const cleaned = stripControlCharacters(raw, ' ').trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLength)}...[truncated]`;
}

/**
 * Standard HTTP security response headers middleware.
 * Uses popup/Maps/inline-boot/blob-worker-safe CSP directives while enforcing clickjacking
 * protection (`frame-ancestors 'none'`, `X-Frame-Options: DENY`), HSTS on HTTPS, and Permissions-Policy.
 */
export function securityHeadersMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  );
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(), geolocation=()',
  );
  if (req.secure || req.protocol === 'https') {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }
  next();
}

/**
 * Extracts a stable caller identifier for rate limiting (authenticated UID or Express trust-proxy `req.ip`).
 * Never trusts unvalidated raw `X-Forwarded-For` headers directly.
 */
export function resolveCallerRateLimitKey(
  req: express.Request,
  keyPrefix = 'global',
): string {
  const authedUser = (req as {user?: {uid?: string}}).user;
  if (authedUser?.uid) {
    return `${keyPrefix}:uid:${authedUser.uid}`;
  }

  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return `${keyPrefix}:ip:${ip}`;
}

export interface KeyedRateLimiter {
  consume(
    key: string,
    res?: express.Response,
  ): {allowed: boolean; remaining: number; retryAfterSeconds?: number};
}

/**
 * Keyed sliding-window rate limiter for post-authentication UID / OAuth client quotas.
 */
export function createKeyedRateLimiter(
  options: RateLimitOptions,
): KeyedRateLimiter {
  const {windowMs, maxRequests, keyPrefix = 'krl'} = options;
  const buckets = new Map<string, RateLimitBucket>();

  return {
    consume(rawKey: string, res?: express.Response) {
      const now = Date.now();
      if (buckets.size > 5000) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAt <= now) {
            buckets.delete(k);
          }
        }
      }
      const key = `${keyPrefix}:${rawKey}`;
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = {count: 0, resetAt: now + windowMs};
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      const remaining = Math.max(0, maxRequests - bucket.count);
      res?.setHeader('X-RateLimit-Limit', String(maxRequests));
      res?.setHeader('X-RateLimit-Remaining', String(remaining));
      if (bucket.count > maxRequests) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((bucket.resetAt - now) / 1000),
        );
        res?.setHeader('Retry-After', String(retryAfterSeconds));
        return {allowed: false, remaining: 0, retryAfterSeconds};
      }
      return {allowed: true, remaining};
    },
  };
}

/**
 * Sliding-window HTTP rate limiter middleware emitting X-RateLimit-Limit,
 * X-RateLimit-Remaining, and Retry-After headers.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const {windowMs, maxRequests, keyPrefix = 'rl'} = options;
  const buckets = new Map<string, RateLimitBucket>();

  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): void => {
    const now = Date.now();

    // Opportunistically prune expired buckets when map grows
    if (buckets.size > 5000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) {
          buckets.delete(k);
        }
      }
    }

    const key = resolveCallerRateLimitKey(req, keyPrefix);
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = {
        count: 0,
        resetAt: now + windowMs,
      };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'Too Many Requests: Rate limit exceeded',
        retryAfterSeconds,
      });
      return;
    }

    next();
  };
}

/**
 * Tracks active Server-Sent Events (SSE) connections per user to prevent connection exhaustion.
 */
export class SseConcurrencyTracker {
  private activeCounts = new Map<string, number>();
  private readonly maxPerUser: number;

  constructor(maxPerUser = 5) {
    this.maxPerUser = maxPerUser;
  }

  tryAcquire(userId: string): (() => void) | null {
    const current = this.activeCounts.get(userId) || 0;
    if (current >= this.maxPerUser) {
      return null;
    }
    this.activeCounts.set(userId, current + 1);
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const nextCount = (this.activeCounts.get(userId) || 1) - 1;
      if (nextCount <= 0) {
        this.activeCounts.delete(userId);
      } else {
        this.activeCounts.set(userId, nextCount);
      }
    };
  }

  getActiveCount(userId: string): number {
    return this.activeCounts.get(userId) || 0;
  }
}
