import {getAuth} from 'firebase-admin/auth';
import {serverLogger} from '../logging/logger';
import {getAdminApp} from '../services/firebaseAdmin';
import type {AuthUser} from './types';

export const REVOCATION_CACHE_TTL_MS = 60_000;
const MAX_REVOCATION_CACHE_ENTRIES = 2_000;

interface CachedRevocationRecord {
  disabled: boolean;
  validSinceUtcMs: number;
  displayName?: string;
  expiresAtMs: number;
}

/**
 * Thrown when Firebase Auth / IAM upstream verification is temporarily unavailable
 * so callers return HTTP 503 Service Unavailable instead of logging users out with 401.
 */
export class AuthServiceUnavailableError extends Error {
  constructor(message = 'Authentication service temporarily unavailable') {
    super(message);
    this.name = 'AuthServiceUnavailableError';
  }
}

const INVALID_TOKEN_ERROR_CODES = new Set([
  'auth/argument-error',
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/invalid-id-token',
  'auth/invalid-argument',
  'auth/user-disabled',
  'auth/user-not-found',
  'auth/session-cookie-expired',
  'auth/session-cookie-revoked',
]);

function extractErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return '';
  }
  const rawCode = (err as {code?: unknown}).code;
  return typeof rawCode === 'string' || typeof rawCode === 'number'
    ? String(rawCode).toLowerCase()
    : '';
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message.toLowerCase();
  }
  if (err && typeof err === 'object') {
    const rawMsg = (err as {message?: unknown}).message;
    if (typeof rawMsg === 'string') {
      return rawMsg.toLowerCase();
    }
  }
  return '';
}

function isTransientAuthOutageError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = extractErrorCode(err);
  if (code && INVALID_TOKEN_ERROR_CODES.has(code)) {
    return false;
  }
  const msg = extractErrorMessage(err);

  if (
    code === 'auth/internal-error' ||
    code === 'auth/insufficient-permission' ||
    code === 'auth/project-not-found' ||
    code === 'etimedout' ||
    code === 'econnreset' ||
    code === 'econnrefused' ||
    code === 'enotfound' ||
    code === 'eai_again' ||
    code === 'unavailable' ||
    code === 'deadline_exceeded'
  ) {
    return true;
  }

  return (
    msg.includes('service unavailable') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('fetch failed') ||
    msg.includes('network error') ||
    msg.includes('error while making request') ||
    msg.includes('timeout') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('permission_denied') ||
    msg.includes('insufficient permission')
  );
}

const revocationCache = new Map<string, CachedRevocationRecord>();

function getCachedRevocationStatus(
  uid: string,
  nowMs: number,
): CachedRevocationRecord | null {
  const existing = revocationCache.get(uid);
  if (!existing) {
    return null;
  }
  if (existing.expiresAtMs <= nowMs) {
    revocationCache.delete(uid);
    return null;
  }
  // Touch LRU recency
  revocationCache.delete(uid);
  revocationCache.set(uid, existing);
  return existing;
}

function setCachedRevocationStatus(
  uid: string,
  record: CachedRevocationRecord,
): void {
  if (revocationCache.has(uid)) {
    revocationCache.delete(uid);
  } else if (revocationCache.size >= MAX_REVOCATION_CACHE_ENTRIES) {
    const oldestKey = revocationCache.keys().next().value;
    if (oldestKey !== undefined) {
      revocationCache.delete(oldestKey);
    }
  }
  revocationCache.set(uid, record);
}

export class TokenVerifier {
  static clearRevocationCacheForTesting(): void {
    revocationCache.clear();
  }

  static getRevocationCacheSizeForTesting(): number {
    return revocationCache.size;
  }

  /**
   * Extracts Firebase JWT token from 'Authorization: Bearer <token>' header.
   * Returns null if not present or malformed.
   */
  static extractTokenFromHeader(authHeader?: string): string | null {
    if (!authHeader || typeof authHeader !== 'string') {
      return null;
    }

    if (!authHeader.startsWith('Bearer ')) {
      return null;
    }

    const token = authHeader.substring(7).trim();
    if (!token || token === 'undefined' || token === 'null') {
      return null;
    }

    return token;
  }

  /**
   * Verifies Firebase ID Token using fast local signature verification (`checkRevoked = false`)
   * paired with a 60-second per-`uid` `{disabled, validSinceUtcMs}` LRU revocation cache.
   * Returns `null` when the token is invalid/expired/revoked/disabled, and throws
   * `AuthServiceUnavailableError` (HTTP 503) on transient IAM/Auth upstream outages.
   */
  static async verify(token: string): Promise<AuthUser | null> {
    if (!token) {
      return null;
    }

    const auth = getAuth(getAdminApp());
    let decoded: Awaited<ReturnType<typeof auth.verifyIdToken>>;
    try {
      decoded = await auth.verifyIdToken(token, false);
    } catch (err) {
      if (isTransientAuthOutageError(err)) {
        serverLogger.error(
          {
            phase: 'verifyIdToken',
            errorCode: extractErrorCode(err) || undefined,
            errorMessage: err instanceof Error ? err.message : String(err),
          },
          '[TokenVerifier] Firebase Auth verification unavailable',
        );
        throw new AuthServiceUnavailableError(
          err instanceof Error
            ? `Firebase Auth verification temporarily unavailable: ${err.message}`
            : 'Firebase Auth verification temporarily unavailable',
        );
      }
      serverLogger.error({err}, 'Error verifying JWT token in TRPC context');
      return null;
    }

    if (
      !decoded ||
      !decoded.uid ||
      !decoded.email ||
      decoded.email_verified === false
    ) {
      return null;
    }

    let cachedDisplayName: string | undefined;

    if (typeof auth.getUser === 'function') {
      const nowMs = Date.now();
      let revocationRecord = getCachedRevocationStatus(decoded.uid, nowMs);

      if (!revocationRecord) {
        try {
          const userRecord = await auth.getUser(decoded.uid);
          const parsedValidAfterMs = userRecord.tokensValidAfterTime
            ? Date.parse(userRecord.tokensValidAfterTime)
            : 0;
          const recordDisplayName =
            typeof userRecord.displayName === 'string' &&
            userRecord.displayName.trim().length > 0
              ? userRecord.displayName.trim()
              : undefined;
          revocationRecord = {
            disabled: Boolean(userRecord.disabled),
            validSinceUtcMs: Number.isFinite(parsedValidAfterMs)
              ? parsedValidAfterMs
              : 0,
            ...(recordDisplayName ? {displayName: recordDisplayName} : {}),
            expiresAtMs: nowMs + REVOCATION_CACHE_TTL_MS,
          };
          setCachedRevocationStatus(decoded.uid, revocationRecord);
        } catch (err) {
          const code = extractErrorCode(err);
          if (code === 'auth/user-not-found') {
            return null;
          }
          serverLogger.error(
            {
              phase: 'getUser',
              uid: decoded.uid,
              errorCode: code || undefined,
              errorMessage: err instanceof Error ? err.message : String(err),
            },
            '[TokenVerifier] Firebase Auth user lookup unavailable',
          );
          if (isTransientAuthOutageError(err)) {
            throw new AuthServiceUnavailableError(
              err instanceof Error
                ? `Firebase Auth user lookup temporarily unavailable: ${err.message}`
                : 'Firebase Auth user lookup temporarily unavailable',
            );
          }
          throw new AuthServiceUnavailableError(
            'Firebase Auth user status check temporarily unavailable',
          );
        }
      }

      if (revocationRecord.disabled) {
        return null;
      }

      cachedDisplayName = revocationRecord.displayName;

      const tokenAuthTimeMs =
        typeof decoded.auth_time === 'number' &&
        Number.isFinite(decoded.auth_time)
          ? decoded.auth_time * 1000
          : typeof decoded.iat === 'number' && Number.isFinite(decoded.iat)
            ? decoded.iat * 1000
            : 0;
      // Match Firebase Admin SDK revocation semantics: reject any token whose
      // `auth_time` (or fallback `iat`) is missing or strictly older than `tokensValidAfterTime`.
      if (
        revocationRecord.validSinceUtcMs > 0 &&
        (tokenAuthTimeMs <= 0 ||
          tokenAuthTimeMs < revocationRecord.validSinceUtcMs)
      ) {
        return null;
      }
    }

    const tokenDisplayName =
      typeof decoded.name === 'string' && decoded.name.trim().length > 0
        ? decoded.name.trim()
        : undefined;

    return {
      uid: decoded.uid,
      email: decoded.email.toLowerCase(),
      displayName: tokenDisplayName || cachedDisplayName || undefined,
      photoURL: decoded.picture || undefined,
    };
  }
}
