import type express from 'express';
import {TRPCError} from '@trpc/server';
import type {KeyedRateLimiter} from '../middleware/securityGateway';
import {
  AuthServiceUnavailableError,
  extractTokenFromHeader,
  verifyIdToken,
} from './tokenVerifier';
import {getAllowlistPermissions} from './allowlistService';
import {userBootstrapCache} from '../services/userBootstrapCache';
import type {AuthUser, RequestScopedLoaders, SecurityContext} from './types';

function createRequestScopedLoaders(
  callerIsAdmin = false,
): RequestScopedLoaders {
  const userLibrariesByKey = new Map<
    string,
    Promise<{
      libraries: Awaited<
        ReturnType<RequestScopedLoaders['getUserLibraries']>
      >['libraries'];
    }>
  >();
  const readingStatesByUid = new Map<
    string,
    ReturnType<RequestScopedLoaders['getUserReadingStatesMap']>
  >();
  const readingStateOverlaysByUid = new Map<
    string,
    ReturnType<RequestScopedLoaders['getUserReadingStatesOverlayMap']>
  >();

  return {
    getUserLibraries(userId, userEmail, isAdmin = callerIsAdmin) {
      const cacheKey = `${userId}::${(userEmail || '').trim().toLowerCase()}::${isAdmin ? '1' : '0'}`;
      const existing = userLibrariesByKey.get(cacheKey);
      if (existing) {
        return existing;
      }
      const promise = userBootstrapCache.getOrLoadUserLibraries(cacheKey, () =>
        import('../services/library').then(({getUserLibraries}) =>
          getUserLibraries(userId, userEmail, ['owned', 'shared'], isAdmin),
        ),
      );
      userLibrariesByKey.set(cacheKey, promise);
      return promise;
    },

    getUserReadingStatesMap(userId) {
      const existing = readingStatesByUid.get(userId);
      if (existing) {
        return existing;
      }
      const promise = userBootstrapCache.getOrLoadReadingStatesMap(userId, () =>
        import('../services/book').then(({loadUserReadingStatesMap}) =>
          loadUserReadingStatesMap(userId),
        ),
      );
      readingStatesByUid.set(userId, promise);
      return promise;
    },

    getUserReadingStatesOverlayMap(userId) {
      const existingFull = readingStatesByUid.get(userId);
      if (existingFull) {
        return existingFull;
      }
      const existingOverlay = readingStateOverlaysByUid.get(userId);
      if (existingOverlay) {
        return existingOverlay;
      }
      const promise = userBootstrapCache.getOrLoadReadingStatesOverlayMap(
        userId,
        () =>
          import('../services/book').then(({loadUserReadingStatesProjection}) =>
            loadUserReadingStatesProjection(userId),
          ),
      );
      readingStateOverlaysByUid.set(userId, promise);
      return promise;
    },
  };
}

/**
 * Creates the unified SecurityContext for any incoming tRPC request.
 * Determines caller identity via per-request Firebase ID Token (JWT) verification
 * and resolves cached allowlist permissions + request-scoped deduplicated loaders.
 */
export async function createSecurityContext({
  req,
  res,
}: {
  req: express.Request;
  res: express.Response;
}): Promise<SecurityContext> {
  const authStartMs = performance.now();
  const authHeader = req.headers.authorization;

  let user: AuthUser | null = null;
  let isAppAllowed = false;
  let isAdmin = false;
  let hasAiPlan = false;

  const jwtToken = extractTokenFromHeader(authHeader);
  if (jwtToken) {
    try {
      user = await verifyIdToken(jwtToken);
    } catch (err) {
      if (err instanceof AuthServiceUnavailableError) {
        throw new TRPCError({
          code: 'SERVICE_UNAVAILABLE',
          message:
            'Authentication service temporarily unavailable. Please retry.',
        });
      }
      throw err;
    }
  }

  if (user) {
    const uidRateLimiter = (
      res as {locals?: {trpcUidRateLimiter?: KeyedRateLimiter}}
    )?.locals?.trpcUidRateLimiter;
    if (uidRateLimiter) {
      const uidQuota = await uidRateLimiter.consume(user.uid, res);
      if (!uidQuota.allowed) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message:
            'Too Many Requests: Per-user rate limit exceeded. Please retry later.',
        });
      }
    }
  }

  if (user && user.email) {
    const perms = await getAllowlistPermissions(user.email);
    isAppAllowed = perms.isAppAllowed;
    isAdmin = perms.isAdmin;
    hasAiPlan = Boolean(perms.hasAiPlan || perms.isAdmin);
  }

  const authDurationMs = Math.max(0, performance.now() - authStartMs);

  return {
    req,
    res,
    user,
    authSource: 'firebase',
    isAppAllowed,
    isAdmin,
    allowAdminOverride: isAdmin,
    hasAiPlan,
    authDurationMs,
    libraryAccessCache: new Map(),
    requestLoaders: createRequestScopedLoaders(isAdmin),
  };
}

/**
 * Builds a unified SecurityContext from a verified OAuth 2.0 Bearer access token so
 * the public REST API can delegate directly to `appRouter.createCaller(ctx)` and share
 * 100% of RBAC (`libraryProcedure('editor')`), telemetry, and `StagingService` logic.
 */
export function createOauthSecurityContext({
  req,
  res,
  user,
  hasAiPlan,
  authDurationMs,
}: {
  req: express.Request;
  res: express.Response;
  user: AuthUser;
  hasAiPlan: boolean;
  authDurationMs: number;
}): SecurityContext {
  return {
    req,
    res,
    user,
    authSource: 'oauth',
    isAppAllowed: true,
    isAdmin: false,
    allowAdminOverride: false,
    hasAiPlan,
    authDurationMs,
    libraryAccessCache: new Map(),
    requestLoaders: createRequestScopedLoaders(false),
  };
}
