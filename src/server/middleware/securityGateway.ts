import crypto from 'crypto';
import type express from 'express';
import * as firestoreAdmin from 'firebase-admin/firestore';
import {z} from 'zod';
import {validateFirestoreWritePayload} from '../../schemas/common';
import {getAdminDb} from '../services/firebaseAdmin';

const storedRateLimitBucketSchema = z
  .object({
    keyHash: z.string().min(1).max(128),
    count: z.number().int().positive(),
    resetAtMs: z.number().int().positive(),
    expiresAt: z.string().max(100),
  })
  .strict();

export interface RateLimitConsumeResult {
  allowed: boolean;
  count: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds?: number;
}

export interface RateLimitStore {
  consume: (
    key: string,
    windowMs: number,
    maxRequests: number,
  ) => RateLimitConsumeResult | Promise<RateLimitConsumeResult>;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  store?: RateLimitStore;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Single-instance in-memory sliding-window rate limit store (default for Mac Mini & dev).
 */
export function createMemoryRateLimitStore(): RateLimitStore {
  const buckets = new Map<string, RateLimitBucket>();

  return {
    consume(
      key: string,
      windowMs: number,
      maxRequests: number,
    ): RateLimitConsumeResult {
      const now = Date.now();
      if (buckets.size > 5000) {
        for (const [k, b] of buckets.entries()) {
          if (b.resetAt <= now) {
            buckets.delete(k);
          }
        }
      }
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = {count: 0, resetAt: now + windowMs};
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      const remaining = Math.max(0, maxRequests - bucket.count);
      if (bucket.count > maxRequests) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((bucket.resetAt - now) / 1000),
        );
        return {
          allowed: false,
          count: bucket.count,
          remaining: 0,
          resetAt: bucket.resetAt,
          retryAfterSeconds,
        };
      }
      return {
        allowed: true,
        count: bucket.count,
        remaining,
        resetAt: bucket.resetAt,
      };
    },
  };
}

/**
 * Shared multi-instance Firestore-backed rate limit store for Cloud Run replicas
 * (`RATE_LIMIT_STORE=firestore`). Stamps `expiresAt` Timestamp for native Firestore TTL
 * cleanup and falls back to local in-memory limiting if Firestore is briefly unreachable.
 */
export function createFirestoreRateLimitStore(options?: {
  collectionName?: string;
}): RateLimitStore {
  const collectionName = options?.collectionName ?? 'rateLimits';
  const fallbackStore = createMemoryRateLimitStore();

  return {
    async consume(
      key: string,
      windowMs: number,
      maxRequests: number,
    ): Promise<RateLimitConsumeResult> {
      try {
        const db = getAdminDb();
        const docId = crypto
          .createHash('sha256')
          .update(key)
          .digest('hex')
          .slice(0, 40);
        const ref = db.collection(collectionName).doc(docId);

        return await db.runTransaction(async tx => {
          const now = Date.now();
          const snap = await tx.get(ref);
          const raw = snap.exists
            ? ((snap.data() || {}) as {count?: unknown; resetAtMs?: unknown})
            : undefined;
          const prevReset =
            typeof raw?.resetAtMs === 'number' ? raw.resetAtMs : 0;
          const prevCount = typeof raw?.count === 'number' ? raw.count : 0;

          const activeWindow = prevReset > now;
          const nextCount = activeWindow ? prevCount + 1 : 1;
          const nextResetAt = activeWindow ? prevReset : now + windowMs;
          const timestampCtor = (
            firestoreAdmin as {
              Timestamp?: {fromMillis?: (ms: number) => unknown};
            }
          ).Timestamp;
          const expiresAt =
            typeof timestampCtor?.fromMillis === 'function'
              ? timestampCtor.fromMillis(nextResetAt + 60_000)
              : new Date(nextResetAt + 60_000).toISOString();

          const bucketPayload = {
            keyHash: docId,
            count: nextCount,
            resetAtMs: nextResetAt,
            expiresAt,
          };
          validateFirestoreWritePayload(
            storedRateLimitBucketSchema,
            bucketPayload,
            {
              entity: 'StoredRateLimitBucketDoc',
              documentPath: `/${collectionName}/${docId}`,
              operation: 'upsert',
            },
          );
          tx.set(ref, bucketPayload);

          const remaining = Math.max(0, maxRequests - nextCount);
          if (nextCount > maxRequests) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil((nextResetAt - now) / 1000),
            );
            return {
              allowed: false,
              count: nextCount,
              remaining: 0,
              resetAt: nextResetAt,
              retryAfterSeconds,
            };
          }
          return {
            allowed: true,
            count: nextCount,
            remaining,
            resetAt: nextResetAt,
          };
        });
      } catch {
        return fallbackStore.consume(key, windowMs, maxRequests);
      }
    },
  };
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
 * Builds the strict nonce-based Content Security Policy for production HTML documents.
 * Eliminates `'unsafe-inline'` and `'unsafe-eval'` from `script-src` while keeping
 * Firebase Auth popups, Google Fonts, cover imagery, Web Workers, and local emulators working.
 */
export function buildProductionHtmlCsp(
  nonce: string,
  options?: {allowLocalEmulators?: boolean},
): string {
  const allowLocalEmulators = Boolean(options?.allowLocalEmulators);
  const connectSrc = allowLocalEmulators
    ? "'self' https: http://127.0.0.1:* http://localhost:*"
    : "'self' https:";
  const imgSrc = allowLocalEmulators
    ? "'self' data: blob: https: http://127.0.0.1:* http://localhost:*"
    : "'self' data: blob: https:";
  const frameSrc = allowLocalEmulators
    ? "'self' https://*.firebaseapp.com https://accounts.google.com http://127.0.0.1:* http://localhost:*"
    : "'self' https://*.firebaseapp.com https://accounts.google.com";

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://apis.google.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src ${imgSrc}`,
    `connect-src ${connectSrc}`,
    `frame-src ${frameSrc}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Standard HTTP security response headers middleware.
 * Enforces clickjacking protection (`frame-ancestors 'none'`, `X-Frame-Options: DENY`),
 * COOP/CORP isolation, HSTS on HTTPS, and Permissions-Policy. Production HTML documents
 * further upgrade `Content-Security-Policy` to a strict per-request nonce policy.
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
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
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
  ): Promise<{allowed: boolean; remaining: number; retryAfterSeconds?: number}>;
}

/**
 * Keyed sliding-window rate limiter for post-authentication UID / OAuth client quotas.
 * Supports both synchronous in-memory stores and async distributed stores (e.g. Firestore).
 */
export function createKeyedRateLimiter(
  options: RateLimitOptions,
): KeyedRateLimiter {
  const {
    windowMs,
    maxRequests,
    keyPrefix = 'krl',
    store = createMemoryRateLimitStore(),
  } = options;

  return {
    async consume(rawKey: string, res?: express.Response) {
      const key = `${keyPrefix}:${rawKey}`;
      const result = await store.consume(key, windowMs, maxRequests);
      res?.setHeader('X-RateLimit-Limit', String(maxRequests));
      res?.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        const retryAfterSeconds = result.retryAfterSeconds ?? 1;
        res?.setHeader('Retry-After', String(retryAfterSeconds));
        return {allowed: false, remaining: 0, retryAfterSeconds};
      }
      return {allowed: true, remaining: result.remaining};
    },
  };
}

/**
 * Sliding-window HTTP rate limiter middleware emitting X-RateLimit-Limit,
 * X-RateLimit-Remaining, and Retry-After headers. Supports both synchronous
 * in-memory stores and async distributed stores (e.g. Firestore on Cloud Run).
 */
export function createRateLimiter(options: RateLimitOptions) {
  const {
    windowMs,
    maxRequests,
    keyPrefix = 'rl',
    store = createMemoryRateLimitStore(),
  } = options;

  const applyOutcome = (
    outcome: RateLimitConsumeResult,
    res: express.Response,
    next: express.NextFunction,
  ): void => {
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(outcome.remaining));
    if (!outcome.allowed) {
      const retryAfterSeconds = outcome.retryAfterSeconds ?? 1;
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'Too Many Requests: Rate limit exceeded',
        retryAfterSeconds,
      });
      return;
    }
    next();
  };

  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): void => {
    const key = resolveCallerRateLimitKey(req, keyPrefix);
    const resultOrPromise = store.consume(key, windowMs, maxRequests);
    if (resultOrPromise instanceof Promise) {
      void resultOrPromise
        .then(outcome => applyOutcome(outcome, res, next))
        .catch(() => next());
      return;
    }
    applyOutcome(resultOrPromise, res, next);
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
