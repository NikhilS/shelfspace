import crypto from 'node:crypto';
import {getAuth, type DecodedIdToken} from 'firebase-admin/auth';
import {serverLogger} from '../logging/logger';
import {getAdminApp} from '../services/firebaseAdmin';
import type {AuthUser} from './types';

export const REVOCATION_CACHE_TTL_MS = 60_000;
export const VERIFIED_CLAIMS_CACHE_TTL_MS = 15_000;
const MAX_REVOCATION_CACHE_ENTRIES = 2_000;
const MAX_VERIFIED_CLAIMS_CACHE_ENTRIES = 1_000;

interface CachedRevocationRecord {
  disabled: boolean;
  validSinceUtcMs: number;
  displayName?: string;
  expiresAtMs: number;
}

interface CachedDecodedTokenRecord {
  decoded: DecodedIdToken;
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
const inFlightRevocationByUid = new Map<
  string,
  Promise<CachedRevocationRecord | null>
>();
const decodedClaimsCache = new Map<string, CachedDecodedTokenRecord>();
const inFlightDecodedByDigest = new Map<string, Promise<DecodedIdToken>>();
let tokenClaimsCacheEnabledForTests: boolean | null = null;

function isTokenClaimsCacheActive(): boolean {
  if (tokenClaimsCacheEnabledForTests !== null) {
    return tokenClaimsCacheEnabledForTests;
  }
  const isTestRuntime =
    process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  return !isTestRuntime;
}

export function setTokenClaimsCacheEnabledForTests(
  enabled: boolean | null,
): void {
  tokenClaimsCacheEnabledForTests = enabled;
  if (!enabled) {
    decodedClaimsCache.clear();
  }
}

function hashJwtToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getCachedDecodedToken(
  tokenDigest: string,
  nowMs: number,
): DecodedIdToken | null {
  if (!isTokenClaimsCacheActive()) {
    return null;
  }
  const existing = decodedClaimsCache.get(tokenDigest);
  if (!existing) {
    return null;
  }
  const jwtExpMs =
    typeof existing.decoded.exp === 'number' &&
    Number.isFinite(existing.decoded.exp)
      ? existing.decoded.exp * 1000
      : existing.expiresAtMs;
  if (existing.expiresAtMs <= nowMs || jwtExpMs <= nowMs) {
    decodedClaimsCache.delete(tokenDigest);
    return null;
  }
  decodedClaimsCache.delete(tokenDigest);
  decodedClaimsCache.set(tokenDigest, existing);
  return existing.decoded;
}

function setCachedDecodedToken(
  tokenDigest: string,
  decoded: DecodedIdToken,
  nowMs: number,
): void {
  if (!isTokenClaimsCacheActive()) {
    return;
  }
  const jwtExpMs =
    typeof decoded.exp === 'number' && Number.isFinite(decoded.exp)
      ? decoded.exp * 1000
      : nowMs + VERIFIED_CLAIMS_CACHE_TTL_MS;
  const expiresAtMs = Math.min(jwtExpMs, nowMs + VERIFIED_CLAIMS_CACHE_TTL_MS);
  if (expiresAtMs <= nowMs) {
    return;
  }
  if (decodedClaimsCache.has(tokenDigest)) {
    decodedClaimsCache.delete(tokenDigest);
  } else if (decodedClaimsCache.size >= MAX_VERIFIED_CLAIMS_CACHE_ENTRIES) {
    const oldestKey = decodedClaimsCache.keys().next().value;
    if (oldestKey !== undefined) {
      decodedClaimsCache.delete(oldestKey);
    }
  }
  decodedClaimsCache.set(tokenDigest, {decoded, expiresAtMs});
}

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

export function clearTokenRevocationCacheForTesting(): void {
  revocationCache.clear();
  inFlightRevocationByUid.clear();
  decodedClaimsCache.clear();
  inFlightDecodedByDigest.clear();
}

export function getTokenRevocationCacheSizeForTesting(): number {
  return revocationCache.size;
}

/**
 * Extracts Firebase JWT token from 'Authorization: Bearer <token>' header.
 * Returns null if not present or malformed.
 */
export function extractTokenFromHeader(authHeader?: string): string | null {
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
export async function verifyIdToken(token: string): Promise<AuthUser | null> {
  if (!token) {
    return null;
  }

  const auth = getAuth(getAdminApp());
  const nowStartMs = Date.now();
  const tokenDigest = hashJwtToken(token);
  let decoded = getCachedDecodedToken(tokenDigest, nowStartMs);

  if (!decoded) {
    try {
      let inFlightVerify = inFlightDecodedByDigest.get(tokenDigest);
      if (!inFlightVerify) {
        inFlightVerify = auth
          .verifyIdToken(token, false)
          .then(verified => {
            setCachedDecodedToken(tokenDigest, verified, Date.now());
            return verified;
          })
          .finally(() => {
            if (inFlightDecodedByDigest.get(tokenDigest) === inFlightVerify) {
              inFlightDecodedByDigest.delete(tokenDigest);
            }
          });
        inFlightDecodedByDigest.set(tokenDigest, inFlightVerify);
      }
      decoded = await inFlightVerify;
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
      let inFlightRevocation = inFlightRevocationByUid.get(decoded.uid);
      if (!inFlightRevocation) {
        const targetUid = decoded.uid;
        inFlightRevocation =
          (async (): Promise<CachedRevocationRecord | null> => {
            try {
              const userRecord = await auth.getUser(targetUid);
              const parsedValidAfterMs = userRecord.tokensValidAfterTime
                ? Date.parse(userRecord.tokensValidAfterTime)
                : 0;
              const recordDisplayName =
                typeof userRecord.displayName === 'string' &&
                userRecord.displayName.trim().length > 0
                  ? userRecord.displayName.trim()
                  : undefined;
              const fetchedRecord: CachedRevocationRecord = {
                disabled: Boolean(userRecord.disabled),
                validSinceUtcMs: Number.isFinite(parsedValidAfterMs)
                  ? parsedValidAfterMs
                  : 0,
                ...(recordDisplayName ? {displayName: recordDisplayName} : {}),
                expiresAtMs: Date.now() + REVOCATION_CACHE_TTL_MS,
              };
              setCachedRevocationStatus(targetUid, fetchedRecord);
              return fetchedRecord;
            } catch (err) {
              const code = extractErrorCode(err);
              if (code === 'auth/user-not-found') {
                return null;
              }
              serverLogger.error(
                {
                  phase: 'getUser',
                  uid: targetUid,
                  errorCode: code || undefined,
                  errorMessage:
                    err instanceof Error ? err.message : String(err),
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
          })().finally(() => {
            if (inFlightRevocationByUid.get(targetUid) === inFlightRevocation) {
              inFlightRevocationByUid.delete(targetUid);
            }
          });
        inFlightRevocationByUid.set(targetUid, inFlightRevocation);
      }

      revocationRecord = await inFlightRevocation;
      if (!revocationRecord) {
        return null;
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
