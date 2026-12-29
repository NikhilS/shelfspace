import express from 'express';
import compression from 'compression';
import path from 'node:path';
import {
  createFirestoreRateLimitStore,
  createKeyedRateLimiter,
  createRateLimiter,
  type RateLimitStore,
  redactUrlForLog,
  sanitizeLogField,
  securityHeadersMiddleware,
  SseConcurrencyTracker,
} from './middleware/securityGateway';
import {
  reportServerError,
  requestLogContextMiddleware,
  serverLogger,
} from './logging/logger';
import {z} from 'zod';
import {safeIdSchema} from '../schemas/common';
import {resolveDuplicateItemSchema} from '../schemas/deduplication';
import {
  createMediaCoverRouter,
  type MediaCoverFetchFn,
} from './routes/mediaCoverRouter';
import {createPublicApiRouter} from './routes/publicApiRouter';
import {handleShareTargetFallback} from './routes/shareTargetFallback';
import {
  createRuntimeLifecycle,
  type RuntimeLifecycle,
} from './runtimeLifecycle';
import type * as authModule from './auth';
import type * as libraryServiceModule from './services/library';
import type * as enrichmentCoordinatorModule from './services/enrichment-job-coordinator';
import type * as geminiModule from './services/gemini';
import type * as deduplicationModule from './services/deduplication';

export interface LoadedBackendModules {
  trpcMiddleware: express.RequestHandler;
  extractTokenFromHeader: typeof authModule.extractTokenFromHeader;
  verifyIdToken: typeof authModule.verifyIdToken;
  getAllowlistPermissions: typeof authModule.getAllowlistPermissions;
  AuthServiceUnavailableError?: typeof authModule.AuthServiceUnavailableError;
  verifyLibraryAccess: typeof libraryServiceModule.verifyLibraryAccess;
  enrichmentJobCoordinator?: typeof enrichmentCoordinatorModule.enrichmentJobCoordinator;
  generateBookInsightsStream?: typeof geminiModule.generateBookInsightsStream;
  scanLibraryDuplicatesWithProgress?: typeof deduplicationModule.scanLibraryDuplicatesWithProgress;
  batchResolveDuplicatesWithProgress?: typeof deduplicationModule.batchResolveDuplicatesWithProgress;
}

export interface CreateApiAppOptions {
  isProd?: boolean;
  trustProxy?: boolean | number | string | string[];
  lifecycle?: RuntimeLifecycle;
  rateLimitStore?: RateLimitStore;
  verifyWorkerOidcToken?: enrichmentCoordinatorModule.CloudTasksOidcVerifier;
  loadBackendModules?: () => Promise<LoadedBackendModules>;
  sseMaxConcurrentPerUser?: number;
  clientLogMaxRequestsPerMinute?: number;
  trpcMaxRequestsPerMinute?: number;
  sseMaxRequestsPerMinute?: number;
  sseHeartbeatIntervalMs?: number;
  oauthTokenMaxRequestsPerMinute?: number;
  publicStagingMaxRequestsPerMinute?: number;
  mediaCoverMaxRequestsPerMinute?: number;
  mediaCoverFetchImage?: MediaCoverFetchFn;
}

export interface DiagnosticBootLogEntry {
  timestampIso: string;
  timestampMs: number;
  source: 'client' | 'server';
  level: string;
  message: string;
  url?: string;
  stack?: string;
  meta?: string;
}

const MAX_DIAGNOSTIC_BOOT_LOGS = 100;
const recentDiagnosticBootLogs: DiagnosticBootLogEntry[] = [];

export function recordDiagnosticBootLog(
  entry: Omit<DiagnosticBootLogEntry, 'timestampIso' | 'timestampMs'>,
): void {
  const now = new Date();
  recentDiagnosticBootLogs.unshift({
    ...entry,
    timestampIso: now.toISOString(),
    timestampMs: now.getTime(),
  });
  if (recentDiagnosticBootLogs.length > MAX_DIAGNOSTIC_BOOT_LOGS) {
    recentDiagnosticBootLogs.pop();
  }
}

export function getRecentDiagnosticBootLogs(): DiagnosticBootLogEntry[] {
  return [...recentDiagnosticBootLogs];
}

export function clearDiagnosticBootLogs(): void {
  recentDiagnosticBootLogs.length = 0;
}

export const SELF_DESTROYING_SW = `
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map(key => caches.delete(key)));
      } catch (e) {}
      try {
        await self.clients.claim();
      } catch (e) {}
      try {
        await self.registration.unregister();
      } catch (e) {}
    })(),
  );
});
`.trim();

let defaultBackendModulesPromise: Promise<LoadedBackendModules> | null = null;

export function getDefaultBackendModules(): Promise<LoadedBackendModules> {
  if (!defaultBackendModulesPromise) {
    defaultBackendModulesPromise = (async () => {
      const [
        trpcExpress,
        {appRouter},
        {createContext},
        firebaseAdminMod,
        {
          extractTokenFromHeader,
          verifyIdToken,
          getAllowlistPermissions,
          AuthServiceUnavailableError,
        },
        {verifyLibraryAccess},
        {enrichmentJobCoordinator},
      ] = await Promise.all([
        import('@trpc/server/adapters/express'),
        import('./trpc/routers'),
        import('./trpc/trpc'),
        import('./services/firebaseAdmin'),
        import('./auth'),
        import('./services/library'),
        import('./services/enrichment-job-coordinator'),
      ]);

      try {
        firebaseAdminMod.getAdminApp();
        const resolvedProjectId =
          process.env.FIREBASE_PROJECT_ID?.trim() ||
          firebaseAdminMod.firebaseConfig?.projectId ||
          'default';
        const resolvedDbId =
          process.env.FIRESTORE_DATABASE_ID?.trim() ||
          firebaseAdminMod.firebaseConfig?.firestoreDatabaseId ||
          '(default)';
        serverLogger.info(
          `[server] Firebase Admin initialized (project=${resolvedProjectId}, db=${resolvedDbId})`,
        );
      } catch (err) {
        serverLogger.error(
          {err},
          '[server] Failed to initialize Firebase Admin in server.ts',
        );
      }

      const trpcMiddleware = trpcExpress.createExpressMiddleware({
        router: appRouter,
        createContext,
        onError({error, path: procPath, type, ctx}) {
          const userLabel =
            ctx?.user?.email || ctx?.user?.uid || 'unauthenticated';
          const singleLineMsg = (error.message || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (error.code === 'INTERNAL_SERVER_ERROR') {
            reportServerError(error, {
              user: userLabel,
              procedure: procPath || '<unknown>',
            });
          } else {
            serverLogger.warn(
              {
                procedure: procPath || '<unknown>',
                type,
                code: error.code,
                user: userLabel,
              },
              singleLineMsg,
            );
          }
        },
      });

      return {
        trpcMiddleware,
        extractTokenFromHeader,
        verifyIdToken,
        getAllowlistPermissions,
        AuthServiceUnavailableError,
        verifyLibraryAccess,
        enrichmentJobCoordinator,
      };
    })();
  }
  return defaultBackendModulesPromise;
}

/**
 * Builds the Express application with security headers, health probes,
 * client log relay, tRPC adapter, SSE enrichment stream, and JSON API 404 handling.
 */
export function createApiApp(
  options: CreateApiAppOptions = {},
): express.Express {
  const app = express();
  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  const getBackendModules =
    options.loadBackendModules ?? getDefaultBackendModules;
  const sseHeartbeatIntervalMs = options.sseHeartbeatIntervalMs ?? 15_000;
  const lifecycle =
    options.lifecycle ?? createRuntimeLifecycle({initialState: 'ready'});

  app.disable('x-powered-by');
  app.set(
    'trust proxy',
    options.trustProxy ?? (process.env.K_SERVICE ? 1 : 'loopback'),
  );
  app.use(requestLogContextMiddleware);
  app.use(securityHeadersMiddleware);

  // Unauthenticated health & readiness probe endpoints MUST be defined before any auth middleware
  app.get(['/api/health', '/health'], (_req, res) => {
    res.status(200).json({status: 'ok'});
  });

  app.get('/api/ready', (_req, res) => {
    if (lifecycle.isReady()) {
      res.status(200).json({status: 'ready'});
      return;
    }
    const state = lifecycle.getState();
    res.status(503).json({
      status: state === 'draining' ? 'draining' : 'not_ready',
      state,
    });
  });

  // Serve the offline PWA Service Worker in production; in development, serve
  // SELF_DESTROYING_SW so any stale cached Service Worker immediately unregisters and purges CacheStorage.
  app.get('/sw.js', (_req, res) => {
    res.set({
      'Content-Type': 'application/javascript; charset=utf-8',
      'Service-Worker-Allowed': '/',
      'Cache-Control':
        'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
    });
    if (!isProd) {
      res.status(200).send(SELF_DESTROYING_SW);
      return;
    }
    const swPath = path.join(process.cwd(), 'dist', 'sw.js');
    res.sendFile(swPath);
  });

  // Clean up any legacy Workbox/dev-sw endpoints
  app.get(
    ['/dev-sw.js', '/registerSW.js', /^\/workbox-.*\.js$/],
    (req, res) => {
      serverLogger.info(
        `[server] Serving self-destroying Service Worker cleanup script for ${req.originalUrl}`,
      );
      res
        .status(200)
        .set({
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control':
            'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
        })
        .send(SELF_DESTROYING_SW);
    },
  );

  app.use(
    compression({
      filter: (req, res) => {
        if (
          req.path.startsWith('/api/enrichment/stream') ||
          req.path.startsWith('/api/ai/book-insights/stream') ||
          req.path.startsWith('/api/media/cover') ||
          String(req.headers['trpc-accept'] || '').includes('jsonl')
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  // Scoped 15MB parser strictly for exact authenticated image-upload / vision tRPC mutations;
  // all other routes (including unauthenticated requests) stay capped at 2MB.
  const sharedRateLimitStore: RateLimitStore | undefined =
    options.rateLimitStore ??
    (process.env.RATE_LIMIT_STORE === 'firestore'
      ? createFirestoreRateLimitStore()
      : undefined);

  const clientLogRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.clientLogMaxRequestsPerMinute ?? 20,
    keyPrefix: 'client-log',
    store: sharedRateLimitStore,
  });
  const trpcRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.trpcMaxRequestsPerMinute ?? 300,
    keyPrefix: 'trpc',
    store: sharedRateLimitStore,
  });
  const trpcUidRateLimiter = createKeyedRateLimiter({
    windowMs: 60_000,
    maxRequests: options.trpcMaxRequestsPerMinute ?? 300,
    keyPrefix: 'trpc-uid',
    store: sharedRateLimitStore,
  });
  const sseRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.sseMaxRequestsPerMinute ?? 30,
    keyPrefix: 'sse',
    store: sharedRateLimitStore,
  });
  const sseUidRateLimiter = createKeyedRateLimiter({
    windowMs: 60_000,
    maxRequests: options.sseMaxRequestsPerMinute ?? 30,
    keyPrefix: 'sse-uid',
    store: sharedRateLimitStore,
  });
  const sseConcurrencyTracker = new SseConcurrencyTracker(
    options.sseMaxConcurrentPerUser ?? 5,
  );

  // Enforce IP rate limit on /trpc BEFORE JSON body parsing so abusive senders cannot
  // force 15 MB body buffering ahead of rate limiting.
  app.use('/trpc', trpcRateLimiter);

  const IMAGE_UPLOAD_TRPC_PROCS = new Set([
    'gemini.extractBooksFromImage',
    'library.uploadImage',
  ]);
  const BEARER_JWT_SYNTAX_REGEX =
    /^Bearer\s+[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
  const isExactImageUploadRequest = (req: express.Request): boolean => {
    const authHeader = req.headers.authorization;
    if (
      req.method !== 'POST' ||
      typeof authHeader !== 'string' ||
      !BEARER_JWT_SYNTAX_REGEX.test(authHeader.trim())
    ) {
      return false;
    }
    if (!req.path.startsWith('/trpc/')) {
      return false;
    }
    const procs = req.path
      .slice('/trpc/'.length)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    return (
      procs.length > 0 && procs.every(proc => IMAGE_UPLOAD_TRPC_PROCS.has(proc))
    );
  };

  const imageUploadJsonParser = express.json({limit: '15mb'});
  const defaultJsonParser = express.json({limit: '2mb'});
  app.use((req, res, next) => {
    if (isExactImageUploadRequest(req)) {
      imageUploadJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.use(express.urlencoded({limit: '2mb', extended: true}));

  // Structured HTTP request & timing logger with query token redaction
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      const rawUrl = req.originalUrl || req.url;
      const safeUrl = redactUrlForLog(rawUrl);
      const status = res.statusCode;
      const isApiOrTrpc =
        (rawUrl.startsWith('/trpc') || rawUrl.startsWith('/api/')) &&
        !rawUrl.startsWith('/api/media/cover');
      const isDocNavigation =
        req.method === 'GET' &&
        !rawUrl.startsWith('/src/') &&
        !rawUrl.startsWith('/node_modules/') &&
        !rawUrl.startsWith('/@') &&
        !path.extname(req.path);

      if (status >= 400) {
        serverLogger.warn(
          {method: req.method, url: safeUrl, status, durationMs},
          `[HTTP ${status}] ${req.method} ${safeUrl} (${durationMs}ms)`,
        );
        if (status >= 500) {
          recordDiagnosticBootLog({
            source: 'server',
            level: `HTTP_${status}`,
            message: `${req.method} ${safeUrl} (${durationMs}ms)`,
            url: safeUrl,
          });
        }
      } else if (isApiOrTrpc || isDocNavigation) {
        serverLogger.info(
          {method: req.method, url: safeUrl, status, durationMs},
          `[HTTP ${status}] ${req.method} ${safeUrl} (${durationMs}ms)`,
        );
      }
    });
    next();
  });

  // Client-side error & diagnostic log relay endpoint with rate limiting and log sanitization
  app.post('/api/client-log', clientLogRateLimiter, (req, res) => {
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

  // Mount tRPC adapter with post-auth UID rate limiting and structured error logging
  app.use('/trpc', (req, res, next) => {
    res.locals.trpcUidRateLimiter = trpcUidRateLimiter;
    void getBackendModules()
      .then(({trpcMiddleware}) => {
        trpcMiddleware(req, res, next);
      })
      .catch(next);
  });

  // Server-Sent Events (SSE) live stream for background bulk enrichment jobs
  app.get('/api/enrichment/stream', sseRateLimiter, (req, res, next) => {
    if (lifecycle.isDraining()) {
      res.status(503).json({
        error: 'Service Unavailable: Server is draining for shutdown',
      });
      return;
    }
    void (async () => {
      const loadedModules = await getBackendModules();
      const {
        extractTokenFromHeader,
        verifyIdToken,
        getAllowlistPermissions,
        verifyLibraryAccess,
      } = loadedModules;
      const enrichmentJobCoordinator =
        loadedModules.enrichmentJobCoordinator ??
        (await import('./services/enrichment-job-coordinator'))
          .enrichmentJobCoordinator;

      const rawLibraryId =
        typeof req.query.libraryId === 'string'
          ? req.query.libraryId.trim()
          : '';
      if (
        typeof req.query.token === 'string' &&
        req.query.token.trim().length > 0
      ) {
        res.status(400).json({
          error:
            'Query string token authentication is disabled; provide an Authorization Bearer header',
        });
        return;
      }
      const token = extractTokenFromHeader(req.headers.authorization) || '';

      const parsedLibId = safeIdSchema.safeParse(rawLibraryId);
      if (!parsedLibId.success) {
        res.status(400).json({error: 'Missing or invalid libraryId parameter'});
        return;
      }
      const libraryId = parsedLibId.data;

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
          res.status(503).json({
            error:
              'Service Unavailable: Authentication verification unavailable',
          });
          return;
        }
        throw verifyErr;
      }
      if (!user) {
        res.status(401).json({error: 'Unauthorized'});
        return;
      }

      const uidQuota = await sseUidRateLimiter.consume(user.uid, res);
      if (!uidQuota.allowed) {
        res.status(429).json({
          error: 'Too Many Requests: Rate limit exceeded',
          retryAfterSeconds: uidQuota.retryAfterSeconds,
        });
        return;
      }

      let perms: {isAppAllowed: boolean; isAdmin: boolean; hasAiPlan?: boolean};
      try {
        perms = await getAllowlistPermissions(user.email);
      } catch (permErr) {
        serverLogger.error(
          {err: permErr},
          '[SSE] Allowlist lookup temporarily unavailable',
        );
        res.status(503).json({
          error: 'Service Unavailable: Allowlist verification unavailable',
        });
        return;
      }
      if (!perms.isAppAllowed) {
        res.status(403).json({error: 'Forbidden: User not on allowlist'});
        return;
      }

      try {
        await verifyLibraryAccess(user.uid, user.email, libraryId, 'viewer', {
          allowAdminOverride: Boolean(perms.isAdmin),
        });
      } catch {
        res.status(403).json({error: 'Forbidden'});
        return;
      }

      const releaseSseSlot = sseConcurrencyTracker.tryAcquire(user.uid);
      if (!releaseSseSlot) {
        res.status(429).json({
          error: 'Too many concurrent enrichment stream connections',
        });
        return;
      }

      let closed = Boolean(req.destroyed || res.writableEnded);
      let cleanedUp = false;
      let unsubscribe: (() => void) | null = null;
      let unregisterLifecycle: (() => void) | null = null;
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      const cleanupStream = () => {
        if (cleanedUp) {
          return;
        }
        cleanedUp = true;
        closed = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        if (unregisterLifecycle) {
          unregisterLifecycle();
          unregisterLifecycle = null;
        }
        releaseSseSlot();
      };

      req.once('close', cleanupStream);
      res.once('close', cleanupStream);

      if (closed) {
        cleanupStream();
        return;
      }

      try {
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
          close: () => {
            cleanupStream();
            if (!res.writableEnded) {
              res.end();
            }
          },
        });

        if (lifecycle.isDraining()) {
          writeEvent('server:draining', {reason: 'draining'});
          cleanupStream();
          if (!res.writableEnded) {
            res.end();
          }
          return;
        }

        // Subscribe BEFORE reading initial snapshot so events emitted while `getJobStatus`
        // is in flight are buffered and flushed in strict order (closing the subscribe-after-snapshot gap).
        const bufferedEvents: Array<{type: string; payload: unknown}> = [];
        let initialSnapshotSent = false;
        unsubscribe = enrichmentJobCoordinator.subscribeToLibrary(
          libraryId,
          event => {
            if (!initialSnapshotSent) {
              bufferedEvents.push(event);
              return;
            }
            writeEvent(event.type, event.payload);
          },
        );

        const initialSnapshot =
          await enrichmentJobCoordinator.getJobStatus(libraryId);
        if (closed || res.writableEnded) {
          cleanupStream();
          return;
        }
        if (initialSnapshot) {
          writeEvent('job:snapshot', initialSnapshot);
        }
        initialSnapshotSent = true;
        for (const buffered of bufferedEvents) {
          writeEvent(buffered.type, buffered.payload);
        }
        bufferedEvents.length = 0;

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
    })().catch(next);
  });

  const bookInsightsStreamBodySchema = z.object({
    title: z.string().trim().min(1).max(500),
    author: z.string().trim().max(500).default('Unknown Author'),
    type: z.enum(['summary', 'catchup', 'similar', 'authorBio', 'synopsis']),
  });

  // Authenticated AI-plan-gated Server-Sent Events (SSE) stream for live book insights tokens
  app.post('/api/ai/book-insights/stream', sseRateLimiter, (req, res, next) => {
    if (lifecycle.isDraining()) {
      res.status(503).json({
        error: 'Service Unavailable: Server is draining for shutdown',
      });
      return;
    }

    void (async () => {
      const parsedBody = bookInsightsStreamBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({error: 'Invalid book insights stream payload'});
        return;
      }

      const loadedModules = await getBackendModules();
      const {extractTokenFromHeader, verifyIdToken, getAllowlistPermissions} =
        loadedModules;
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
          res.status(503).json({
            error:
              'Service Unavailable: Authentication verification unavailable',
          });
          return;
        }
        throw verifyErr;
      }
      if (!user) {
        res.status(401).json({error: 'Unauthorized'});
        return;
      }

      const uidQuota = await sseUidRateLimiter.consume(user.uid, res);
      if (!uidQuota.allowed) {
        res.status(429).json({
          error: 'Too Many Requests: Rate limit exceeded',
          retryAfterSeconds: uidQuota.retryAfterSeconds,
        });
        return;
      }

      let perms: {
        isAppAllowed: boolean;
        isAdmin: boolean;
        hasAiPlan?: boolean;
      };
      try {
        perms = await getAllowlistPermissions(user.email);
      } catch (permErr) {
        serverLogger.error(
          {err: permErr},
          '[AI-SSE] Allowlist lookup temporarily unavailable',
        );
        res.status(503).json({
          error: 'Service Unavailable: Allowlist verification unavailable',
        });
        return;
      }
      if (!perms.isAppAllowed || (!perms.hasAiPlan && !perms.isAdmin)) {
        res.status(403).json({
          error: 'Forbidden: Active AI plan required for streaming insights',
        });
        return;
      }

      const releaseSseSlot = sseConcurrencyTracker.tryAcquire(user.uid);
      if (!releaseSseSlot) {
        res.status(429).json({
          error: 'Too many concurrent AI stream connections',
        });
        return;
      }

      const abortController = new AbortController();
      let closed = Boolean(
        res.writableEnded || res.destroyed || req.socket?.destroyed,
      );
      let cleanedUp = false;

      const cleanup = () => {
        if (cleanedUp) {
          return;
        }
        cleanedUp = true;
        closed = true;
        if (!abortController.signal.aborted) {
          abortController.abort();
        }
        releaseSseSlot();
      };

      // On POST endpoints, express.json() has already consumed `req`, so `req`
      // emits `close` immediately on EOF in Node 22+. Watch `res` close instead.
      res.once('close', () => {
        if (!res.writableEnded) {
          cleanup();
        }
      });

      if (closed) {
        cleanup();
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
        res.write(`event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      try {
        const streamInsightsFn =
          loadedModules.generateBookInsightsStream ??
          (await import('./services/gemini')).generateBookInsightsStream;

        await streamInsightsFn(
          parsedBody.data.title,
          parsedBody.data.author,
          parsedBody.data.type,
          chunkText => {
            writeEvent('chunk', {text: chunkText});
          },
          abortController.signal,
        );

        writeEvent('done', {ok: true});
      } catch (streamErr) {
        if (!closed && !res.writableEnded) {
          const errMsg =
            streamErr instanceof Error
              ? streamErr.message
              : 'Failed to stream book insights';
          writeEvent('error', {error: errMsg});
        }
      } finally {
        cleanup();
        if (!res.writableEnded) {
          res.end();
        }
      }
    })().catch(next);
  });

  // Authenticated SSE stream for progressive server-side Author & Book duplicate scanning
  app.get(
    '/api/libraries/:libraryId/duplicates/stream',
    sseRateLimiter,
    (req, res, next) => {
      if (lifecycle.isDraining()) {
        res.status(503).json({
          error: 'Service Unavailable: Server is draining for shutdown',
        });
        return;
      }

      void (async () => {
        const parsedLibId = safeIdSchema.safeParse(req.params.libraryId);
        if (!parsedLibId.success) {
          res.status(400).json({error: 'Invalid libraryId parameter'});
          return;
        }
        const libraryId = parsedLibId.data;
        const forceRefresh =
          req.query.forceRefresh === 'true' || req.query.forceRefresh === '1';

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
            res.status(503).json({
              error:
                'Service Unavailable: Authentication verification unavailable',
            });
            return;
          }
          throw verifyErr;
        }
        if (!user) {
          res.status(401).json({error: 'Unauthorized'});
          return;
        }

        const uidQuota = await sseUidRateLimiter.consume(user.uid, res);
        if (!uidQuota.allowed) {
          res.status(429).json({
            error: 'Too Many Requests: Rate limit exceeded',
            retryAfterSeconds: uidQuota.retryAfterSeconds,
          });
          return;
        }

        let perms: {
          isAppAllowed: boolean;
          isAdmin: boolean;
          hasAiPlan?: boolean;
        };
        try {
          perms = await getAllowlistPermissions(user.email);
        } catch (permErr) {
          serverLogger.error(
            {err: permErr},
            '[Dedupe-SSE] Allowlist lookup temporarily unavailable',
          );
          res.status(503).json({
            error: 'Service Unavailable: Allowlist verification unavailable',
          });
          return;
        }
        if (!perms.isAppAllowed) {
          res.status(403).json({error: 'Forbidden: User not on allowlist'});
          return;
        }

        try {
          await verifyLibraryAccess(user.uid, user.email, libraryId, 'viewer', {
            allowAdminOverride: Boolean(perms.isAdmin),
          });
        } catch {
          res.status(403).json({error: 'Forbidden'});
          return;
        }

        const releaseSseSlot = sseConcurrencyTracker.tryAcquire(user.uid);
        if (!releaseSseSlot) {
          res.status(429).json({
            error: 'Too many concurrent deduplication stream connections',
          });
          return;
        }

        let closed = Boolean(req.destroyed || res.writableEnded);
        let cleanedUp = false;
        let unregisterLifecycle: (() => void) | null = null;

        const cleanup = () => {
          if (cleanedUp) {
            return;
          }
          cleanedUp = true;
          closed = true;
          if (unregisterLifecycle) {
            unregisterLifecycle();
            unregisterLifecycle = null;
          }
          releaseSseSlot();
        };

        req.once('close', cleanup);
        res.once('close', cleanup);

        if (closed) {
          cleanup();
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
          close: () => {
            cleanup();
            if (!res.writableEnded) {
              res.end();
            }
          },
        });

        try {
          const scanFn =
            loadedModules.scanLibraryDuplicatesWithProgress ??
            (await import('./services/deduplication'))
              .scanLibraryDuplicatesWithProgress;

          await scanFn({
            userId: user.uid,
            libraryId,
            allowAiAdjudication: Boolean(
              perms.isAdmin || perms.hasAiPlan === true,
            ),
            forceRefresh,
            onEvent: event => {
              writeEvent(event.type, event.payload);
            },
          });
        } catch (streamErr) {
          if (!closed && !res.writableEnded) {
            const errMsg =
              streamErr instanceof Error
                ? streamErr.message
                : 'Failed to scan library duplicates';
            writeEvent('scan:error', {error: errMsg});
          }
        } finally {
          cleanup();
          if (!res.writableEnded) {
            res.end();
          }
        }
      })().catch(next);
    },
  );

  const batchResolveStreamBodySchema = z
    .object({
      items: z.array(resolveDuplicateItemSchema).min(1).max(50),
    })
    .strict();

  // Authenticated SSE stream for live per-cluster batch deduplication resolution
  app.post(
    '/api/libraries/:libraryId/duplicates/resolve-stream',
    sseRateLimiter,
    (req, res, next) => {
      if (lifecycle.isDraining()) {
        res.status(503).json({
          error: 'Service Unavailable: Server is draining for shutdown',
        });
        return;
      }

      void (async () => {
        const parsedLibId = safeIdSchema.safeParse(req.params.libraryId);
        const parsedBody = batchResolveStreamBodySchema.safeParse(req.body);
        if (!parsedLibId.success || !parsedBody.success) {
          res
            .status(400)
            .json({error: 'Invalid batch duplicate resolution payload'});
          return;
        }
        const libraryId = parsedLibId.data;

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
            res.status(503).json({
              error:
                'Service Unavailable: Authentication verification unavailable',
            });
            return;
          }
          throw verifyErr;
        }
        if (!user) {
          res.status(401).json({error: 'Unauthorized'});
          return;
        }

        const uidQuota = await sseUidRateLimiter.consume(user.uid, res);
        if (!uidQuota.allowed) {
          res.status(429).json({
            error: 'Too Many Requests: Rate limit exceeded',
            retryAfterSeconds: uidQuota.retryAfterSeconds,
          });
          return;
        }

        let perms: {
          isAppAllowed: boolean;
          isAdmin: boolean;
          hasAiPlan?: boolean;
        };
        try {
          perms = await getAllowlistPermissions(user.email);
        } catch (permErr) {
          serverLogger.error(
            {err: permErr},
            '[Dedupe-Resolve-SSE] Allowlist lookup temporarily unavailable',
          );
          res.status(503).json({
            error: 'Service Unavailable: Allowlist verification unavailable',
          });
          return;
        }
        if (!perms.isAppAllowed) {
          res.status(403).json({error: 'Forbidden: User not on allowlist'});
          return;
        }

        try {
          await verifyLibraryAccess(user.uid, user.email, libraryId, 'editor', {
            allowAdminOverride: Boolean(perms.isAdmin),
          });
        } catch {
          res.status(403).json({error: 'Forbidden'});
          return;
        }

        const releaseSseSlot = sseConcurrencyTracker.tryAcquire(user.uid);
        if (!releaseSseSlot) {
          res.status(429).json({
            error: 'Too many concurrent deduplication stream connections',
          });
          return;
        }

        const abortController = new AbortController();
        let closed = Boolean(
          res.writableEnded || res.destroyed || req.socket?.destroyed,
        );
        let cleanedUp = false;
        let unregisterLifecycle: (() => void) | null = null;

        const cleanup = () => {
          if (cleanedUp) {
            return;
          }
          cleanedUp = true;
          closed = true;
          if (!abortController.signal.aborted) {
            abortController.abort();
          }
          if (unregisterLifecycle) {
            unregisterLifecycle();
            unregisterLifecycle = null;
          }
          releaseSseSlot();
        };

        res.once('close', () => {
          if (!res.writableEnded) {
            cleanup();
          }
        });

        if (closed) {
          cleanup();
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
          close: () => {
            cleanup();
            if (!res.writableEnded) {
              res.end();
            }
          },
        });

        try {
          const batchFn =
            loadedModules.batchResolveDuplicatesWithProgress ??
            (await import('./services/deduplication'))
              .batchResolveDuplicatesWithProgress;

          const result = await batchFn({
            userId: user.uid,
            allowAiAdjudication: Boolean(
              perms.isAdmin || perms.hasAiPlan === true,
            ),
            input: {
              libraryId,
              items: parsedBody.data.items,
            },
            signal: abortController.signal,
            onProgress: progress => {
              writeEvent('resolve:progress', progress);
            },
          });

          writeEvent('resolve:complete', result);
        } catch (streamErr) {
          if (!closed && !res.writableEnded) {
            const errMsg =
              streamErr instanceof Error
                ? streamErr.message
                : 'Failed to resolve duplicate clusters';
            writeEvent('resolve:error', {error: errMsg});
          }
        } finally {
          cleanup();
          if (!res.writableEnded) {
            res.end();
          }
        }
      })().catch(next);
    },
  );

  const workerTaskBodySchema = z.object({
    libraryId: safeIdSchema,
    jobId: safeIdSchema,
    continuationCount: z.number().int().min(0).max(100).optional(),
    maxRunMs: z.number().int().positive().max(1_800_000).optional(),
  });

  // Mode A Cloud Tasks OIDC-authenticated enrichment worker endpoint.
  // Returns 503 during SIGTERM drain so Cloud Tasks retries cleanly on a healthy instance.
  app.post('/api/internal/enrichment/worker', (req, res, next) => {
    void (async () => {
      if (lifecycle.isDraining()) {
        res.status(503).json({
          error: 'Service Unavailable: Server is draining; retry task',
        });
        return;
      }

      const verifyWorkerOidcToken =
        options.verifyWorkerOidcToken ??
        (await import('./services/enrichment-job-coordinator'))
          .verifyCloudTasksOidcToken;
      const authResult = await verifyWorkerOidcToken(req.headers.authorization);
      if (!authResult.ok) {
        res.status(authResult.status).json({error: authResult.error});
        return;
      }

      const parsedBody = workerTaskBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({
          error: 'Invalid worker task payload',
        });
        return;
      }

      const loadedModules = await getBackendModules();
      const coordinator =
        loadedModules.enrichmentJobCoordinator ??
        (await import('./services/enrichment-job-coordinator'))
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

  // Express POST /share-target fallback for environments where the Service Worker is not yet active
  app.post('/share-target', (req, res, next) => {
    void handleShareTargetFallback(req, res).catch(next);
  });

  // Mount same-origin SSRF-safe book cover resizing proxy (`GET /api/media/cover`)
  app.use(
    createMediaCoverRouter({
      maxRequestsPerMinute: options.mediaCoverMaxRequestsPerMinute,
      rateLimitStore: sharedRateLimitStore,
      fetchImage: options.mediaCoverFetchImage,
    }),
  );

  // Mount OAuth 2.0 discovery, token/revocation endpoints, OpenAPI 3.1.0 spec, and Public Staging REST v1
  app.use(
    createPublicApiRouter({
      oauthTokenMaxRequestsPerMinute: options.oauthTokenMaxRequestsPerMinute,
      publicStagingMaxRequestsPerMinute:
        options.publicStagingMaxRequestsPerMinute,
      rateLimitStore: sharedRateLimitStore,
    }),
  );

  // Dedicated API 404 handler (Express 5 prefix mount catches all unmatched /api/* routes)
  app.use('/api', (req, res) => {
    serverLogger.warn(`[API 404] ${req.method} ${req.originalUrl}`);
    res.status(404).json({
      error: `Not Found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Final Express error middleware: reports unexpected 5xx exceptions and returns structured JSON for API/tRPC paths
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const status =
        typeof (err as {status?: unknown})?.status === 'number'
          ? (err as {status: number}).status
          : typeof (err as {statusCode?: unknown})?.statusCode === 'number'
            ? (err as {statusCode: number}).statusCode
            : 500;
      const safeUrl = redactUrlForLog(req.originalUrl || req.url);
      if (status >= 500) {
        reportServerError(err, {
          httpMethod: req.method,
          httpUrl: safeUrl,
          responseStatusCode: status,
        });
      }
      if (
        safeUrl.startsWith('/api/') ||
        safeUrl.startsWith('/trpc') ||
        safeUrl.startsWith('/share-target')
      ) {
        res.status(status).json({
          error:
            status === 413
              ? 'Payload Too Large'
              : status >= 500
                ? 'Internal Server Error'
                : err instanceof Error
                  ? err.message
                  : 'Request Error',
        });
        return;
      }
      next(err);
    },
  );

  return app;
}
