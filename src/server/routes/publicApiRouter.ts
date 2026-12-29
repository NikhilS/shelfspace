import express from 'express';
import {TRPCError} from '@trpc/server';
import {buildPublicApiMarkdownGuide} from '../../lib/publicApiGuide';
import {
  buildAipErrorEnvelope,
  decodeOffsetPageToken,
  encodeOffsetPageToken,
  mapTrpcCodeToAipStatus,
  mapTrpcCodeToHttpStatus,
} from '../../schemas/aip';
import {safeIdSchema} from '../../schemas/common';
import {
  publicBatchCreateStagedBooksRequestSchema,
  publicBatchCreateStagedBooksResponseSchema,
  publicCreateStagedBookRequestSchema,
  publicListLibrariesQuerySchema,
  publicListLibrariesResponseSchema,
  publicListStagedBooksQuerySchema,
  publicListStagedBooksResponseSchema,
  publicStageableLibrarySummarySchema,
  toPublicStagedBookResource,
  type OauthScope,
  type PublicStageableLibrarySummary,
} from '../../schemas/oauth';
import {createOauthSecurityContext} from '../auth';
import {
  createKeyedRateLimiter,
  createRateLimiter,
  type RateLimitStore,
} from '../middleware/securityGateway';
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
  rateLimitStore?: RateLimitStore;
}

function sendMappedOauthTrpcError(res: express.Response, err: TRPCError): void {
  const status = mapTrpcCodeToHttpStatus(err.code);
  if (err.code === 'SERVICE_UNAVAILABLE') {
    res.status(503).json({
      error: 'temporarily_unavailable',
      error_description:
        err.message || 'Service temporarily unavailable. Please retry.',
    });
    return;
  }
  res.status(status).json({
    error: err.code.toLowerCase(),
    error_description: err.message,
  });
}

function sendV1AipTrpcError(
  res: express.Response,
  err: TRPCError,
  fallback500Message: string,
): void {
  const code = mapTrpcCodeToHttpStatus(err.code);
  res.status(code).json(
    buildAipErrorEnvelope({
      code,
      status: mapTrpcCodeToAipStatus(err.code),
      message: code >= 500 ? fallback500Message : err.message,
    }),
  );
}

function setNoStoreHeaders(res: express.Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

function validateV1LibraryIdParam(
  rawLibraryId: unknown,
  res: express.Response,
): string | null {
  const parsedLibraryId = safeIdSchema.safeParse(rawLibraryId);
  if (!parsedLibraryId.success) {
    res.status(400).json(
      buildAipErrorEnvelope({
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'Invalid libraryId path parameter.',
        fieldViolations: [
          {
            field: 'libraryId',
            description: 'Invalid libraryId path parameter.',
          },
        ],
      }),
    );
    return null;
  }
  if (parsedLibraryId.data.startsWith('virtual_')) {
    res.status(403).json(
      buildAipErrorEnvelope({
        code: 403,
        status: 'PERMISSION_DENIED',
        message:
          'Virtual reading shelves cannot be targeted by public staging APIs.',
      }),
    );
    return null;
  }
  return parsedLibraryId.data;
}

export function createPublicApiRouter(
  options: PublicApiRouterOptions = {},
): express.Router {
  const router = express.Router();

  const oauthEndpointIpLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.oauthTokenMaxRequestsPerMinute ?? 30,
    keyPrefix: 'oauth-token',
    store: options.rateLimitStore,
  });

  const oauthClientLimiter = createKeyedRateLimiter({
    windowMs: 60_000,
    maxRequests: options.publicStagingMaxRequestsPerMinute ?? 60,
    keyPrefix: 'oauth-client',
    store: options.rateLimitStore,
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

  // RFC 6749 + RFC 7636 OAuth 2.0 Token Endpoint (strictly RFC 6749 JSON error format)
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
        if (err instanceof TRPCError) {
          sendMappedOauthTrpcError(res, err);
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  // RFC 7009 OAuth 2.0 Revocation Endpoint (strictly RFC 6749/7009 JSON error format)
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
        if (err instanceof TRPCError) {
          sendMappedOauthTrpcError(res, err);
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  async function authenticateAndRateLimitV1Request(
    req: express.Request,
    res: express.Response,
    requiredScope: OauthScope,
  ) {
    setNoStoreHeaders(res);
    const authStartMs = performance.now();
    let verifiedOauth;
    try {
      verifiedOauth = await OauthService.verifyBearerAccessToken({
        authorizationHeader: req.headers.authorization,
        requiredScope,
      });
    } catch (err) {
      if (err instanceof OauthProtocolError) {
        if (err.wwwAuthenticate) {
          res.setHeader('WWW-Authenticate', err.wwwAuthenticate);
        }
        res.status(err.statusCode).json(
          buildAipErrorEnvelope({
            code: err.statusCode,
            message: err.errorDescription || err.error,
            reason: err.error,
          }),
        );
        return null;
      }
      if (err instanceof TRPCError) {
        sendV1AipTrpcError(
          res,
          err,
          'Authentication service temporarily unavailable.',
        );
        return null;
      }
      throw err;
    }

    const authDurationMs = Math.max(0, performance.now() - authStartMs);
    const clientQuota = await oauthClientLimiter.consume(
      verifiedOauth.client.id,
      res,
    );
    if (!clientQuota.allowed) {
      res.status(429).json(
        buildAipErrorEnvelope({
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message:
            'OAuth client rate limit exceeded. Wait for Retry-After seconds before retrying.',
          retryDelaySeconds: clientQuota.retryAfterSeconds ?? 1,
          reason: 'RATE_LIMIT_EXCEEDED',
        }),
      );
      return null;
    }

    return {verifiedOauth, authDurationMs};
  }

  // 1. AIP-132: GET /api/v1/libraries
  router.get('/api/v1/libraries', (req, res, next) => {
    void (async () => {
      const auth = await authenticateAndRateLimitV1Request(
        req,
        res,
        'staging:read',
      );
      if (!auth) {
        return;
      }

      const parsedQuery = publicListLibrariesQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json(
          buildAipErrorEnvelope({
            code: 400,
            status: 'INVALID_ARGUMENT',
            message:
              parsedQuery.error.issues[0]?.message ||
              'Invalid query parameters.',
            fieldViolations: parsedQuery.error.issues.map(issue => ({
              field: issue.path.map(String).join('.') || '$query',
              description: issue.message,
            })),
          }),
        );
        return;
      }

      const {appRouter} = await import('../trpc/routers');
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
          .libraries.list({scopes: ['owned', 'shared']});

        const allSummaries: PublicStageableLibrarySummary[] = listed.libraries
          .filter(
            (lib): lib is typeof lib & {callerRole: 'owner' | 'editor'} =>
              !lib.id.startsWith('virtual_') &&
              (lib.callerRole === 'owner' || lib.callerRole === 'editor'),
          )
          .map(lib => ({
            name: `libraries/${lib.id}`,
            id: lib.id,
            displayName: lib.name,
            role: lib.callerRole,
            pendingStagedCount: Math.max(0, lib.pendingStagedCount ?? 0),
          }))
          .sort((a, b) => {
            if (a.role !== b.role) {
              return a.role === 'owner' ? -1 : 1;
            }
            const byName = a.displayName.localeCompare(b.displayName);
            return byName !== 0 ? byName : a.id.localeCompare(b.id);
          });

        const startOffset = parsedQuery.data.pageToken
          ? (decodeOffsetPageToken(parsedQuery.data.pageToken) ?? -1)
          : 0;
        if (startOffset < 0) {
          res.status(400).json(
            buildAipErrorEnvelope({
              code: 400,
              status: 'INVALID_ARGUMENT',
              message: 'Invalid pageToken query parameter.',
              fieldViolations: [
                {field: 'pageToken', description: 'Malformed pageToken.'},
              ],
            }),
          );
          return;
        }
        const pageItems = allSummaries.slice(
          startOffset,
          startOffset + parsedQuery.data.pageSize,
        );
        const nextOffset = startOffset + pageItems.length;
        const nextPageToken =
          nextOffset < allSummaries.length
            ? encodeOffsetPageToken(nextOffset)
            : undefined;

        const validatedPayload = publicListLibrariesResponseSchema.parse({
          libraries: pageItems,
          ...(nextPageToken ? {nextPageToken} : {}),
        });
        res.status(200).json(validatedPayload);
      } catch (err) {
        if (err instanceof TRPCError) {
          sendV1AipTrpcError(
            res,
            err,
            'Internal server error while listing libraries.',
          );
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  // 2. AIP-131: GET /api/v1/libraries/:libraryId
  router.get('/api/v1/libraries/:libraryId', (req, res, next) => {
    void (async () => {
      const auth = await authenticateAndRateLimitV1Request(
        req,
        res,
        'staging:read',
      );
      if (!auth) {
        return;
      }

      const libraryId = validateV1LibraryIdParam(req.params.libraryId, res);
      if (!libraryId) {
        return;
      }

      const {appRouter} = await import('../trpc/routers');
      const oauthCtx = createOauthSecurityContext({
        req,
        res,
        user: auth.verifiedOauth.user,
        hasAiPlan: auth.verifiedOauth.hasAiPlan,
        authDurationMs: auth.authDurationMs,
      });

      try {
        const lib = await appRouter
          .createCaller(oauthCtx)
          .libraries.get({libraryId});
        if (lib.callerRole !== 'owner' && lib.callerRole !== 'editor') {
          res.status(403).json(
            buildAipErrorEnvelope({
              code: 403,
              status: 'PERMISSION_DENIED',
              message:
                'Owner or Editor access is required to inspect this library via the Public Staging API.',
            }),
          );
          return;
        }

        const summary = publicStageableLibrarySummarySchema.parse({
          name: `libraries/${lib.id}`,
          id: lib.id,
          displayName: lib.name,
          role: lib.callerRole,
          pendingStagedCount: Math.max(0, lib.pendingStagedCount ?? 0),
        });
        res.status(200).json(summary);
      } catch (err) {
        if (err instanceof TRPCError) {
          sendV1AipTrpcError(
            res,
            err,
            'Internal server error while fetching library.',
          );
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  // 3. AIP-132: GET /api/v1/libraries/:libraryId/stagedBooks
  router.get('/api/v1/libraries/:libraryId/stagedBooks', (req, res, next) => {
    void (async () => {
      const auth = await authenticateAndRateLimitV1Request(
        req,
        res,
        'staging:read',
      );
      if (!auth) {
        return;
      }

      const libraryId = validateV1LibraryIdParam(req.params.libraryId, res);
      if (!libraryId) {
        return;
      }

      const parsedQuery = publicListStagedBooksQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json(
          buildAipErrorEnvelope({
            code: 400,
            status: 'INVALID_ARGUMENT',
            message:
              parsedQuery.error.issues[0]?.message ||
              'Invalid query parameters.',
            fieldViolations: parsedQuery.error.issues.map(issue => ({
              field: issue.path.map(String).join('.') || '$query',
              description: issue.message,
            })),
          }),
        );
        return;
      }

      const {appRouter} = await import('../trpc/routers');
      const oauthCtx = createOauthSecurityContext({
        req,
        res,
        user: auth.verifiedOauth.user,
        hasAiPlan: auth.verifiedOauth.hasAiPlan,
        authDurationMs: auth.authDurationMs,
      });

      try {
        const result = await appRouter.createCaller(oauthCtx).stagedBooks.list({
          libraryId,
          status: parsedQuery.data.status,
          pageSize: parsedQuery.data.pageSize,
          ...(parsedQuery.data.pageToken
            ? {pageToken: parsedQuery.data.pageToken}
            : {}),
        });

        const payload = publicListStagedBooksResponseSchema.parse({
          stagedBooks: result.stagedBooks.map(doc =>
            toPublicStagedBookResource(libraryId, doc),
          ),
          ...(result.nextPageToken
            ? {nextPageToken: result.nextPageToken}
            : {}),
        });
        res.status(200).json(payload);
      } catch (err) {
        if (err instanceof TRPCError) {
          sendV1AipTrpcError(
            res,
            err,
            'Internal server error while listing staged books.',
          );
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  // 4. AIP-133: POST /api/v1/libraries/:libraryId/stagedBooks (single draft resource creation)
  router.post('/api/v1/libraries/:libraryId/stagedBooks', (req, res, next) => {
    void (async () => {
      const auth = await authenticateAndRateLimitV1Request(
        req,
        res,
        'staging:write',
      );
      if (!auth) {
        return;
      }

      const libraryId = validateV1LibraryIdParam(req.params.libraryId, res);
      if (!libraryId) {
        return;
      }

      const parsedBody = publicCreateStagedBookRequestSchema.safeParse(
        req.body ?? {},
      );
      if (!parsedBody.success) {
        res.status(400).json(
          buildAipErrorEnvelope({
            code: 400,
            status: 'INVALID_ARGUMENT',
            message:
              parsedBody.error.issues[0]?.message ||
              'Invalid single staged book request payload.',
            fieldViolations: parsedBody.error.issues.map(issue => ({
              field: issue.path.map(String).join('.') || '$body',
              description: issue.message,
            })),
          }),
        );
        return;
      }

      const {appRouter} = await import('../trpc/routers');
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
          .stagedBooks.batchCreate({
            libraryId,
            books: [parsedBody.data.book],
            ...(parsedBody.data.sourceLabel
              ? {sourceLabel: parsedBody.data.sourceLabel}
              : {}),
            ...(parsedBody.data.requestId
              ? {requestId: parsedBody.data.requestId}
              : {}),
            autoEnrich: parsedBody.data.autoEnrich,
            source: 'api',
          });

        const firstDoc = result.stagedBooks[0];
        if (!firstDoc) {
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Staged book creation returned no resource.',
          });
        }
        res.status(201).json(toPublicStagedBookResource(libraryId, firstDoc));
      } catch (err) {
        if (err instanceof TRPCError) {
          sendV1AipTrpcError(
            res,
            err,
            'Internal server error while staging book.',
          );
          return;
        }
        throw err;
      }
    })().catch(next);
  });

  // 5. AIP-233: POST /api/v1/libraries/:libraryId/stagedBooks:batchCreate (1..50 draft books)
  router.post(
    '/api/v1/libraries/:libraryId/stagedBooks\\:batchCreate',
    (req, res, next) => {
      void (async () => {
        const auth = await authenticateAndRateLimitV1Request(
          req,
          res,
          'staging:write',
        );
        if (!auth) {
          return;
        }

        const libraryId = validateV1LibraryIdParam(req.params.libraryId, res);
        if (!libraryId) {
          return;
        }

        const parsedBody = publicBatchCreateStagedBooksRequestSchema.safeParse(
          req.body ?? {},
        );
        if (!parsedBody.success) {
          res.status(400).json(
            buildAipErrorEnvelope({
              code: 400,
              status: 'INVALID_ARGUMENT',
              message:
                parsedBody.error.issues[0]?.message ||
                'Invalid batch staging request payload.',
              fieldViolations: parsedBody.error.issues.map(issue => ({
                field: issue.path.map(String).join('.') || '$body',
                description: issue.message,
              })),
            }),
          );
          return;
        }

        const {appRouter} = await import('../trpc/routers');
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
            .stagedBooks.batchCreate({
              libraryId,
              books: parsedBody.data.books,
              ...(parsedBody.data.sourceLabel
                ? {sourceLabel: parsedBody.data.sourceLabel}
                : {}),
              ...(parsedBody.data.requestId
                ? {requestId: parsedBody.data.requestId}
                : {}),
              autoEnrich: parsedBody.data.autoEnrich,
              source: 'api',
            });

          const payload = publicBatchCreateStagedBooksResponseSchema.parse({
            stagedBooks: result.stagedBooks.map(doc =>
              toPublicStagedBookResource(libraryId, doc),
            ),
            deduplicatedCount: result.deduplicatedCount,
            pendingStagedCount: result.pendingStagedCount,
          });
          res.status(201).json(payload);
        } catch (err) {
          if (err instanceof TRPCError) {
            sendV1AipTrpcError(
              res,
              err,
              'Internal server error while staging books.',
            );
            return;
          }
          throw err;
        }
      })().catch(next);
    },
  );

  return router;
}
