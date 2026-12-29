import express from 'express';
import {z} from 'zod';
import {buildAipErrorEnvelope} from '../../schemas/aip';
import {safeIdSchema} from '../../schemas/common';
import {resolveDuplicateItemSchema} from '../../schemas/deduplication';
import type {AuthUser, LibraryRole, SecurityPermissions} from '../auth';
import type {
  DiagnosticBootLogEntry,
  LoadedBackendModules,
} from '../createApiApp';
import {serverLogger} from '../logging/logger';
import {
  sanitizeLogField,
  type KeyedRateLimiter,
  type SseConcurrencyTracker,
} from '../middleware/securityGateway';
import type {RuntimeLifecycle} from '../runtimeLifecycle';
import type {CloudTasksOidcVerifier} from '../services/enrichment-job-coordinator';

export interface CreateInternalStreamRouterOptions {
  lifecycle: RuntimeLifecycle;
  getBackendModules: () => Promise<LoadedBackendModules>;
  clientLogRateLimiter: express.RequestHandler;
  sseRateLimiter: express.RequestHandler;
  sseUidRateLimiter: KeyedRateLimiter;
  sseConcurrencyTracker: SseConcurrencyTracker;
  sseHeartbeatIntervalMs: number;
  verifyWorkerOidcToken?: CloudTasksOidcVerifier;
  recordDiagnosticBootLog: (
    entry: Omit<DiagnosticBootLogEntry, 'timestampIso' | 'timestampMs'>,
  ) => void;
}

interface AuthenticatedSseSession<Body = undefined> {
  req: express.Request;
  res: express.Response;
  loadedModules: LoadedBackendModules;
  user: AuthUser;
  perms: SecurityPermissions;
  libraryId?: string;
  body: Body;
  signal: AbortSignal;
  isClosed: () => boolean;
  writeEvent: (eventType: string, payload: unknown) => void;
  closeStream: () => void;
  registerCleanup: (fn: () => void) => void;
}

interface SseEndpointConfig<Body = undefined> {
  method: 'GET' | 'POST';
  requireLibraryRole?: LibraryRole;
  requireAiPlan?: boolean;
  keepOpenWithHeartbeat?: boolean;
  bodySchema?: z.ZodType<Body>;
  handler: (session: AuthenticatedSseSession<Body>) => Promise<void>;
}

const bookInsightsStreamBodySchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    author: z.string().trim().max(500).default('Unknown Author'),
    type: z.enum(['summary', 'catchup', 'similar', 'authorBio', 'synopsis']),
  })
  .strict();

const batchResolveStreamBodySchema = z
  .object({
    items: z.array(resolveDuplicateItemSchema).min(1).max(50),
  })
  .strict();

const workerTaskBodySchema = z
  .object({
    libraryId: safeIdSchema,
    jobId: safeIdSchema,
    continuationCount: z.number().int().min(0).max(100).optional(),
    maxRunMs: z.number().int().positive().max(1_800_000).optional(),
  })
  .strict();

function sendAipError(
  res: express.Response,
  httpStatus: number,
  message: string,
  options?: {
    fieldViolations?: Array<{field: string; description: string}>;
    retryDelaySeconds?: number;
  },
): void {
  res.status(httpStatus).json(
    buildAipErrorEnvelope({
      code: httpStatus,
      message,
      fieldViolations: options?.fieldViolations,
      retryDelaySeconds: options?.retryDelaySeconds,
    }),
  );
}

export function createInternalStreamRouter(
  options: CreateInternalStreamRouterOptions,
): express.Router {
  const router = express.Router();
  const {
    lifecycle,
    getBackendModules,
    clientLogRateLimiter,
    sseRateLimiter,
    sseUidRateLimiter,
    sseConcurrencyTracker,
    sseHeartbeatIntervalMs,
    recordDiagnosticBootLog,
  } = options;

  function withAuthenticatedSseStream<Body = undefined>(
    config: SseEndpointConfig<Body>,
  ): express.RequestHandler {
    return (req, res, next) => {
      if (lifecycle.isDraining()) {
        sendAipError(
          res,
          503,
          'Service Unavailable: Server is draining for shutdown.',
        );
        return;
      }

      void (async () => {
        if (
          typeof req.query.token === 'string' &&
          req.query.token.trim().length > 0
        ) {
          sendAipError(
            res,
            400,
            'Query string token authentication is disabled; provide an Authorization Bearer header.',
          );
          return;
        }

        let validatedLibraryId: string | undefined;
        if (config.requireLibraryRole) {
          const parsedLibId = safeIdSchema.safeParse(req.params.libraryId);
          if (!parsedLibId.success) {
            sendAipError(res, 400, 'Missing or invalid libraryId parameter.');
            return;
          }
          validatedLibraryId = parsedLibId.data;
        }

        let parsedBody = undefined as Body;
        if (config.bodySchema) {
          const bodyCheck = config.bodySchema.safeParse(req.body);
          if (!bodyCheck.success) {
            sendAipError(res, 400, 'Invalid stream request payload.', {
              fieldViolations: bodyCheck.error.issues.map(issue => ({
                field:
                  issue.path.length > 0
                    ? issue.path.map(String).join('.')
                    : '$root',
                description: issue.message,
              })),
            });
            return;
          }
          parsedBody = bodyCheck.data;
        }

        const loadedModules = await getBackendModules();
        const {
          extractTokenFromHeader,
          verifyIdToken,
          getAllowlistPermissions,
          verifyLibraryAccess,
        } = loadedModules;
        const token = extractTokenFromHeader(req.headers.authorization) || '';

        let user: Awaited<ReturnType<typeof verifyIdToken>>;
        try {
          user = await verifyIdToken(token);
        } catch (verifyErr) {
          if (
            (loadedModules.AuthServiceUnavailableError &&
              verifyErr instanceof loadedModules.AuthServiceUnavailableError) ||
            (verifyErr instanceof Error &&
              verifyErr.name === 'AuthServiceUnavailableError')
          ) {
            sendAipError(
              res,
              503,
              'Service Unavailable: Authentication verification unavailable.',
            );
            return;
          }
          throw verifyErr;
        }
        if (!user) {
          sendAipError(res, 401, 'Authentication required.');
          return;
        }

        const uidQuota = await sseUidRateLimiter.consume(user.uid, res);
        if (!uidQuota.allowed) {
          sendAipError(res, 429, 'Too Many Requests: Rate limit exceeded.', {
            retryDelaySeconds: uidQuota.retryAfterSeconds,
          });
          return;
        }

        let perms: SecurityPermissions;
        try {
          perms = await getAllowlistPermissions(user.email);
        } catch (permErr) {
          serverLogger.error(
            {err: permErr},
            '[SSE] Allowlist lookup temporarily unavailable',
          );
          sendAipError(
            res,
            503,
            'Service Unavailable: Allowlist verification unavailable.',
          );
          return;
        }
        if (!perms.isAppAllowed) {
          sendAipError(res, 403, 'Forbidden: User is not on the allowlist.');
          return;
        }
        if (config.requireAiPlan && !perms.hasAiPlan && !perms.isAdmin) {
          sendAipError(
            res,
            403,
            'Forbidden: Active AI plan required for this stream.',
          );
          return;
        }

        if (config.requireLibraryRole && validatedLibraryId) {
          try {
            await verifyLibraryAccess(
              user.uid,
              user.email,
              validatedLibraryId,
              config.requireLibraryRole,
              {allowAdminOverride: Boolean(perms.isAdmin)},
            );
          } catch {
            sendAipError(
              res,
              403,
              'Forbidden: Insufficient library permissions.',
            );
            return;
          }
        }

        const releaseSseSlot = sseConcurrencyTracker.tryAcquire(user.uid);
        if (!releaseSseSlot) {
          sendAipError(
            res,
            429,
            'Too many concurrent stream connections for this user.',
          );
          return;
        }

        const abortController = new AbortController();
        const extraCleanups: Array<() => void> = [];
        let closed =
          config.method === 'POST'
            ? Boolean(
                res.writableEnded || res.destroyed || req.socket?.destroyed,
              )
            : Boolean(req.destroyed || res.writableEnded);
        let cleanedUp = false;
        let unregisterLifecycle: (() => void) | null = null;
        let heartbeat: ReturnType<typeof setInterval> | null = null;

        const cleanupStream = () => {
          if (cleanedUp) {
            return;
          }
          cleanedUp = true;
          closed = true;
          if (!abortController.signal.aborted) {
            abortController.abort();
          }
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          while (extraCleanups.length > 0) {
            const fn = extraCleanups.pop();
            fn?.();
          }
          if (unregisterLifecycle) {
            unregisterLifecycle();
            unregisterLifecycle = null;
          }
          releaseSseSlot();
        };

        const closeStream = () => {
          cleanupStream();
          if (!res.writableEnded) {
            res.end();
          }
        };

        if (config.method === 'GET') {
          req.once('close', cleanupStream);
          res.once('close', cleanupStream);
        } else {
          res.once('close', () => {
            if (!res.writableEnded) {
              cleanupStream();
            }
          });
        }

        if (closed) {
          cleanupStream();
          return;
        }

        res.status(200).set({
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();

        const writeEvent = (eventType: string, payload: unknown) => {
          if (closed || res.writableEnded) {
            return;
          }
          res.write(
            `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`,
          );
        };

        unregisterLifecycle = lifecycle.registerSseStream({
          notifyDraining: reason => {
            writeEvent('server:draining', {reason});
          },
          close: closeStream,
        });

        if (lifecycle.isDraining()) {
          writeEvent('server:draining', {reason: 'draining'});
          closeStream();
          return;
        }

        if (config.keepOpenWithHeartbeat) {
          try {
            await config.handler({
              req,
              res,
              loadedModules,
              user,
              perms,
              libraryId: validatedLibraryId,
              body: parsedBody,
              signal: abortController.signal,
              isClosed: () => closed || res.writableEnded,
              writeEvent,
              closeStream,
              registerCleanup: fn => extraCleanups.push(fn),
            });
            if (closed || res.writableEnded) {
              cleanupStream();
              return;
            }
            heartbeat = setInterval(() => {
              if (closed || res.writableEnded) {
                cleanupStream();
                return;
              }
              res.write(': heartbeat\n\n');
            }, sseHeartbeatIntervalMs);
            heartbeat.unref?.();
          } catch (streamErr) {
            cleanupStream();
            throw streamErr;
          }
          return;
        }

        try {
          await config.handler({
            req,
            res,
            loadedModules,
            user,
            perms,
            libraryId: validatedLibraryId,
            body: parsedBody,
            signal: abortController.signal,
            isClosed: () => closed || res.writableEnded,
            writeEvent,
            closeStream,
            registerCleanup: fn => extraCleanups.push(fn),
          });
        } finally {
          closeStream();
        }
      })().catch(next);
    };
  }

  // Client-side error & diagnostic log relay endpoint
  router.post('/api/internal/clientLogs', clientLogRateLimiter, (req, res) => {
    const {
      level = 'error',
      message,
      stack,
      url,
      userAgent,
      meta,
    } = (req.body as {
      level?: string;
      message?: string;
      stack?: string;
      url?: string;
      userAgent?: string;
      meta?: unknown;
    }) || {};
    const combined = `${message || ''} ${stack || ''}`.toLowerCase();
    if (
      combined.includes('websocket closed without opened') ||
      combined.includes('failed to connect to websocket')
    ) {
      res.status(200).json({received: true, ignored: true});
      return;
    }
    const cleanLevel = sanitizeLogField(level, 16).toUpperCase() || 'ERROR';
    const cleanMessage =
      sanitizeLogField(message, 1000) || 'Unknown client log';
    const cleanUrl = sanitizeLogField(url, 500) || 'n/a';
    const cleanUa = sanitizeLogField(userAgent, 120) || 'n/a';
    const cleanStack = stack ? sanitizeLogField(stack, 4000) : undefined;
    const cleanMeta = meta ? sanitizeLogField(meta, 500) : undefined;
    const prefix = `[CLIENT_${cleanLevel}]`;

    recordDiagnosticBootLog({
      source: 'client',
      level: cleanLevel,
      message: cleanMessage,
      url: cleanUrl,
      ...(cleanStack ? {stack: cleanStack} : {}),
      ...(cleanMeta ? {meta: cleanMeta} : {}),
    });

    serverLogger.error(
      {
        source: 'client',
        level: cleanLevel,
        url: cleanUrl,
        userAgent: cleanUa,
        ...(cleanStack ? {stack: cleanStack} : {}),
        ...(cleanMeta ? {meta: cleanMeta} : {}),
      },
      `${prefix} ${cleanMessage}`,
    );
    res.status(200).json({received: true});
  });

  // Live background enrichment job SSE stream
  router.get(
    '/api/internal/libraries/:libraryId/enrichmentJobs\\:stream',
    sseRateLimiter,
    withAuthenticatedSseStream({
      method: 'GET',
      requireLibraryRole: 'viewer',
      keepOpenWithHeartbeat: true,
      async handler(session) {
        const libraryId = session.libraryId ?? '';
        const enrichmentJobCoordinator =
          session.loadedModules.enrichmentJobCoordinator ??
          (await import('../services/enrichment-job-coordinator'))
            .enrichmentJobCoordinator;

        const bufferedEvents: Array<{type: string; payload: unknown}> = [];
        let initialSnapshotSent = false;
        const unsubscribe = enrichmentJobCoordinator.subscribeToLibrary(
          libraryId,
          event => {
            if (!initialSnapshotSent) {
              bufferedEvents.push(event);
              return;
            }
            session.writeEvent(event.type, event.payload);
          },
        );
        session.registerCleanup(unsubscribe);

        const initialSnapshot =
          await enrichmentJobCoordinator.getJobStatus(libraryId);
        if (session.isClosed()) {
          return;
        }
        if (initialSnapshot) {
          session.writeEvent('job:snapshot', initialSnapshot);
        }
        initialSnapshotSent = true;
        for (const buffered of bufferedEvents) {
          session.writeEvent(buffered.type, buffered.payload);
        }
        bufferedEvents.length = 0;
      },
    }),
  );

  // Progressive server-side Author & Book duplicate scan SSE stream
  router.get(
    '/api/internal/libraries/:libraryId/duplicateClusters\\:stream',
    sseRateLimiter,
    withAuthenticatedSseStream({
      method: 'GET',
      requireLibraryRole: 'viewer',
      async handler(session) {
        const libraryId = session.libraryId ?? '';
        const forceRefresh =
          session.req.query.forceRefresh === 'true' ||
          session.req.query.forceRefresh === '1';
        try {
          const scanFn =
            session.loadedModules.scanLibraryDuplicatesWithProgress ??
            (await import('../services/deduplication'))
              .scanLibraryDuplicatesWithProgress;

          await scanFn({
            userId: session.user.uid,
            libraryId,
            allowAiAdjudication: Boolean(
              session.perms.isAdmin || session.perms.hasAiPlan === true,
            ),
            forceRefresh,
            onEvent: event => {
              session.writeEvent(event.type, event.payload);
            },
          });
        } catch (streamErr) {
          if (!session.isClosed()) {
            const errMsg =
              streamErr instanceof Error
                ? streamErr.message
                : 'Failed to scan library duplicates';
            session.writeEvent('scan:error', {error: errMsg});
          }
        }
      },
    }),
  );

  // Live per-cluster batch deduplication resolution SSE stream
  router.post(
    '/api/internal/libraries/:libraryId/duplicateClusters\\:batchResolveStream',
    sseRateLimiter,
    withAuthenticatedSseStream({
      method: 'POST',
      requireLibraryRole: 'editor',
      bodySchema: batchResolveStreamBodySchema,
      async handler(session) {
        const libraryId = session.libraryId ?? '';
        try {
          const batchFn =
            session.loadedModules.batchResolveDuplicatesWithProgress ??
            (await import('../services/deduplication'))
              .batchResolveDuplicatesWithProgress;

          const result = await batchFn({
            userId: session.user.uid,
            allowAiAdjudication: Boolean(
              session.perms.isAdmin || session.perms.hasAiPlan === true,
            ),
            input: {
              libraryId,
              items: session.body.items,
            },
            signal: session.signal,
            onProgress: progress => {
              session.writeEvent('resolve:progress', progress);
            },
          });

          session.writeEvent('resolve:complete', result);
        } catch (streamErr) {
          if (!session.isClosed()) {
            const errMsg =
              streamErr instanceof Error
                ? streamErr.message
                : 'Failed to resolve duplicate clusters';
            session.writeEvent('resolve:error', {error: errMsg});
          }
        }
      },
    }),
  );

  // Live streaming AI literary book insights SSE endpoint
  router.post(
    '/api/internal/books\\:streamInsights',
    sseRateLimiter,
    withAuthenticatedSseStream({
      method: 'POST',
      requireAiPlan: true,
      bodySchema: bookInsightsStreamBodySchema,
      async handler(session) {
        try {
          const streamInsightsFn =
            session.loadedModules.generateBookInsightsStream ??
            (await import('../services/gemini')).generateBookInsightsStream;

          await streamInsightsFn(
            session.body.title,
            session.body.author,
            session.body.type,
            chunkText => {
              session.writeEvent('chunk', {text: chunkText});
            },
            session.signal,
          );

          session.writeEvent('done', {ok: true});
        } catch (streamErr) {
          if (!session.isClosed()) {
            const errMsg =
              streamErr instanceof Error
                ? streamErr.message
                : 'Failed to stream book insights';
            session.writeEvent('error', {error: errMsg});
          }
        }
      },
    }),
  );

  // Mode A Cloud Tasks OIDC-authenticated enrichment worker endpoint
  router.post('/api/internal/enrichmentJobs\\:runWorker', (req, res, next) => {
    void (async () => {
      if (lifecycle.isDraining()) {
        sendAipError(
          res,
          503,
          'Service Unavailable: Server is draining; retry task.',
        );
        return;
      }

      const verifyWorkerOidcToken =
        options.verifyWorkerOidcToken ??
        (await import('../services/enrichment-job-coordinator'))
          .verifyCloudTasksOidcToken;
      const authResult = await verifyWorkerOidcToken(req.headers.authorization);
      if (!authResult.ok) {
        sendAipError(res, authResult.status, authResult.error);
        return;
      }

      const parsedBody = workerTaskBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        sendAipError(res, 400, 'Invalid worker task payload.');
        return;
      }

      const loadedModules = await getBackendModules();
      const coordinator =
        loadedModules.enrichmentJobCoordinator ??
        (await import('../services/enrichment-job-coordinator'))
          .enrichmentJobCoordinator;

      const result = await coordinator.executeDispatchedWorkerTask({
        libraryId: parsedBody.data.libraryId,
        jobId: parsedBody.data.jobId,
        continuationCount: parsedBody.data.continuationCount,
        maxRunMs: parsedBody.data.maxRunMs,
        isDraining: () => lifecycle.isDraining(),
      });

      if (
        result.outcome === 'draining' ||
        result.outcome === 'already_leased'
      ) {
        res.status(503).json({
          status: result.outcome,
          retryable: true,
          jobId: result.jobId,
          libraryId: result.libraryId,
        });
        return;
      }

      res.status(200).json(result);
    })().catch(next);
  });

  return router;
}
