import express from 'express';
import {TRPCError} from '@trpc/server';
import {buildPublicApiMarkdownGuide} from '../../lib/publicApiGuide';
import {safeIdSchema} from '../../schemas/common';
import {
  publicListLibrariesResponseSchema,
  publicStageBooksRequestSchema,
  type PublicStageableLibrarySummary,
} from '../../schemas/oauth';
import {createOauthSecurityContext} from '../auth/context';
import {createRateLimiter} from '../middleware/securityGateway';
import {OauthProtocolError, OauthService} from '../services/oauth';
import {
  buildOauthAuthorizationServerMetadata,
  buildPublicStagingOpenApiSpec,
  resolvePublicBaseUrlWithSource,
} from './openapiSpec';

const API_DISCOVERY_LINK_HEADER =
  '</api/v1/openapi.json>; rel="service-desc", </api/v1/guide.md>; rel="service-doc"; type="text/markdown"';

function applyPublicDiscoveryHeaders(
  res: express.Response,
  fromConfiguredAppUrl: boolean,
): void {
  res.vary('Host');
  res.vary('X-Forwarded-Host');
  res.vary('X-Forwarded-Proto');
  res.setHeader(
    'Cache-Control',
    fromConfiguredAppUrl ? 'public, max-age=300' : 'private, max-age=60',
  );
  res.setHeader('Link', API_DISCOVERY_LINK_HEADER);
}

function sendPublicMarkdownGuide(
  req: express.Request,
  res: express.Response,
): void {
  const {baseUrl, fromConfiguredAppUrl} = resolvePublicBaseUrlWithSource(req);
  applyPublicDiscoveryHeaders(res, fromConfiguredAppUrl);
  res
    .status(200)
    .set('Content-Type', 'text/markdown; charset=utf-8')
    .send(buildPublicApiMarkdownGuide(baseUrl));
}

export interface PublicApiRouterOptions {
  oauthTokenMaxRequestsPerMinute?: number;
  publicStagingMaxRequestsPerMinute?: number;
}

interface ClientRateBucket {
  count: number;
  resetAt: number;
}

function createPerClientRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
}) {
  const buckets = new Map<string, ClientRateBucket>();

  return function checkClientRateLimit(
    clientId: string,
    res: express.Response,
  ): boolean {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [key, bucket] of buckets.entries()) {
        if (bucket.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }

    let bucket = buckets.get(clientId);
    if (!bucket || bucket.resetAt <= now) {
      bucket = {count: 0, resetAt: now + options.windowMs};
      buckets.set(clientId, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > options.maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((bucket.resetAt - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'rate_limit_exceeded',
        error_description:
          'OAuth client rate limit exceeded. Wait for Retry-After seconds before retrying.',
        retryAfterSeconds,
      });
      return false;
    }

    return true;
  };
}

function setNoStoreHeaders(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

const TRPC_HTTP_STATUS_BY_CODE: Partial<Record<TRPCError['code'], number>> = {
  BAD_REQUEST: 400,
  PARSE_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNPROCESSABLE_CONTENT: 422,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
};

function mapTrpcErrorToHttpStatus(code: TRPCError['code']): number {
  return TRPC_HTTP_STATUS_BY_CODE[code] ?? 500;
}

/**
 * Builds the standards-compliant OAuth 2.0 + Public Staging REST v1 Express router.
 *
 * Exposes ONLY:
 * - `GET  /.well-known/oauth-authorization-server` (RFC 8414 discovery)
 * - `GET  /llms.txt` & `GET /api/v1/guide.md`      (Plain-Markdown API guide for coding agents)
 * - `GET  /developers`                             (Markdown content negotiation for agents; SPA fallthrough for browsers)
 * - `POST /api/oauth/token`                        (RFC 6749 + RFC 7636 token endpoint)
 * - `POST /api/oauth/revoke`                       (RFC 7009 revocation endpoint)
 * - `GET  /api/v1/openapi.json`                    (OpenAPI 3.1.0 specification)
 * - `GET  /api/v1/libraries`                       (List editable destination libraries)
 * - `POST /api/v1/libraries/:libraryId/staged-books` (Stage draft books into a library)
 */
export function createPublicApiRouter(
  options: PublicApiRouterOptions = {},
): express.Router {
  const router = express.Router();

  const oauthEndpointIpLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.oauthTokenMaxRequestsPerMinute ?? 30,
    keyPrefix: 'oauth-token',
  });

  const checkOauthClientLimit = createPerClientRateLimiter({
    windowMs: 60_000,
    maxRequests: options.publicStagingMaxRequestsPerMinute ?? 60,
  });

  router.get('/.well-known/oauth-authorization-server', (req, res) => {
    const {baseUrl, fromConfiguredAppUrl} = resolvePublicBaseUrlWithSource(req);
    applyPublicDiscoveryHeaders(res, fromConfiguredAppUrl);
    res.status(200).json(buildOauthAuthorizationServerMetadata(baseUrl));
  });

  router.get('/llms.txt', (req, res) => {
    sendPublicMarkdownGuide(req, res);
  });

  router.get('/api/v1/guide.md', (req, res) => {
    sendPublicMarkdownGuide(req, res);
  });

  router.get('/developers', (req, res, next) => {
    res.setHeader('Link', API_DISCOVERY_LINK_HEADER);
    res.vary('Accept');
    const formatParam =
      typeof req.query.format === 'string'
        ? req.query.format.trim().toLowerCase()
        : '';
    const acceptHeader = (req.headers.accept || '').toLowerCase();
    if (
      formatParam === 'md' ||
      formatParam === 'markdown' ||
      acceptHeader.includes('text/markdown')
    ) {
      sendPublicMarkdownGuide(req, res);
      return;
    }
    next();
  });

  router.get('/api/v1/openapi.json', (req, res) => {
    const {baseUrl, fromConfiguredAppUrl} = resolvePublicBaseUrlWithSource(req);
    applyPublicDiscoveryHeaders(res, fromConfiguredAppUrl);
    res.status(200).json(buildPublicStagingOpenApiSpec(baseUrl));
  });

  router.post('/api/oauth/token', oauthEndpointIpLimiter, (req, res, next) => {
    void (async () => {
      setNoStoreHeaders(res);
      try {
        const tokenPayload = await OauthService.exchangeToken({
          authorizationHeader: req.headers.authorization,
          body: req.body ?? {},
        });
        res.status(200).json(tokenPayload);
      } catch (err) {
        if (err instanceof OauthProtocolError) {
          if (err.wwwAuthenticate) {
            res.setHeader('WWW-Authenticate', err.wwwAuthenticate);
          }
          res.status(err.statusCode).json(err.toJsonBody());
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  router.post('/api/oauth/revoke', oauthEndpointIpLimiter, (req, res, next) => {
    void (async () => {
      setNoStoreHeaders(res);
      try {
        await OauthService.revokeToken({
          authorizationHeader: req.headers.authorization,
          body: req.body ?? {},
        });
        res.status(200).json({revoked: true});
      } catch (err) {
        if (err instanceof OauthProtocolError) {
          if (err.wwwAuthenticate) {
            res.setHeader('WWW-Authenticate', err.wwwAuthenticate);
          }
          res.status(err.statusCode).json(err.toJsonBody());
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  async function authenticateAndRateLimitV1Request(
    req: express.Request,
    res: express.Response,
  ) {
    setNoStoreHeaders(res);
    const authStartMs = performance.now();
    let verifiedOauth;
    try {
      verifiedOauth = await OauthService.verifyBearerAccessToken({
        authorizationHeader: req.headers.authorization,
        requiredScope: 'staging:write',
      });
    } catch (err) {
      if (err instanceof OauthProtocolError) {
        if (err.wwwAuthenticate) {
          res.setHeader('WWW-Authenticate', err.wwwAuthenticate);
        }
        res.status(err.statusCode).json(err.toJsonBody());
        return null;
      }
      throw err;
    }

    const authDurationMs = Math.max(0, performance.now() - authStartMs);
    if (!checkOauthClientLimit(verifiedOauth.client.id, res)) {
      return null;
    }

    return {verifiedOauth, authDurationMs};
  }

  router.get('/api/v1/libraries', (req, res, next) => {
    void (async () => {
      const auth = await authenticateAndRateLimitV1Request(req, res);
      if (!auth) {
        return;
      }

      const {appRouter} = await import('../trpc/routers/_app');
      const oauthCtx = createOauthSecurityContext({
        req,
        res,
        user: auth.verifiedOauth.user,
        hasAiPlan: auth.verifiedOauth.hasAiPlan,
        authDurationMs: auth.authDurationMs,
      });

      try {
        const listed = await appRouter
          .createCaller(oauthCtx)
          .library.list({scopes: ['owned', 'shared']});

        const summaries: PublicStageableLibrarySummary[] = listed.libraries
          .filter(
            (lib): lib is typeof lib & {callerRole: 'owner' | 'editor'} =>
              !lib.id.startsWith('virtual_') &&
              (lib.callerRole === 'owner' || lib.callerRole === 'editor'),
          )
          .map(lib => ({
            id: lib.id,
            name: lib.name,
            role: lib.callerRole,
            pendingStagedCount: Math.max(0, lib.pendingStagedCount ?? 0),
          }))
          .sort((a, b) => {
            if (a.role !== b.role) {
              return a.role === 'owner' ? -1 : 1;
            }
            const byName = a.name.localeCompare(b.name);
            return byName !== 0 ? byName : a.id.localeCompare(b.id);
          });

        const validatedPayload = publicListLibrariesResponseSchema.parse({
          libraries: summaries,
        });
        res.status(200).json(validatedPayload);
      } catch (err) {
        if (err instanceof TRPCError) {
          const status = mapTrpcErrorToHttpStatus(err.code);
          res.status(status).json({
            error: err.code.toLowerCase(),
            error_description:
              status >= 500
                ? 'Internal server error while listing libraries.'
                : err.message,
          });
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  router.post('/api/v1/libraries/:libraryId/staged-books', (req, res, next) => {
    void (async () => {
      const auth = await authenticateAndRateLimitV1Request(req, res);
      if (!auth) {
        return;
      }

      // 3. Validate URL path `:libraryId` and request JSON body against shared Zod schemas
      const parsedLibraryId = safeIdSchema.safeParse(req.params.libraryId);
      if (!parsedLibraryId.success) {
        res.status(400).json({
          error: 'invalid_request',
          error_description: 'Invalid libraryId path parameter.',
        });
        return;
      }
      if (parsedLibraryId.data.startsWith('virtual_')) {
        res.status(403).json({
          error: 'forbidden',
          error_description:
            'Virtual reading shelves cannot be targeted by public staging APIs.',
        });
        return;
      }

      const parsedBody = publicStageBooksRequestSchema.safeParse(
        req.body ?? {},
      );
      if (!parsedBody.success) {
        res.status(400).json({
          error: 'invalid_request',
          error_description:
            parsedBody.error.issues[0]?.message ||
            'Invalid staging request payload.',
          issues: parsedBody.error.issues.map(issue => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        });
        return;
      }

      // 4. Delegate directly through the shared tRPC AppRouter caller so RBAC
      // (`libraryProcedure('editor')`), Server-Timing diagnostics, enrichment,
      // duplicate matching, and `sourceExternalId` idempotency stay 100% shared with UI!
      const {appRouter} = await import('../trpc/routers/_app');
      const oauthCtx = createOauthSecurityContext({
        req,
        res,
        user: auth.verifiedOauth.user,
        hasAiPlan: auth.verifiedOauth.hasAiPlan,
        authDurationMs: auth.authDurationMs,
      });

      try {
        const result = await appRouter
          .createCaller(oauthCtx)
          .staging.stageBooks({
            libraryId: parsedLibraryId.data,
            books: parsedBody.data.books,
            ...(parsedBody.data.sourceLabel
              ? {sourceLabel: parsedBody.data.sourceLabel}
              : {}),
            autoEnrich: parsedBody.data.autoEnrich,
            source: 'api',
          });

        res.status(201).json(result);
      } catch (err) {
        if (err instanceof TRPCError) {
          const status = mapTrpcErrorToHttpStatus(err.code);
          res.status(status).json({
            error: err.code.toLowerCase(),
            error_description:
              status >= 500
                ? 'Internal server error while staging books.'
                : err.message,
          });
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  return router;
}
