import express from 'express';
import compression from 'compression';
import path from 'node:path';
import {
  createFirestoreRateLimitStore,
  createKeyedRateLimiter,
  createRateLimiter,
  type RateLimitStore,
  redactUrlForLog,
  securityHeadersMiddleware,
  SseConcurrencyTracker,
} from './middleware/securityGateway';
import {
  reportServerError,
  requestLogContextMiddleware,
  serverLogger,
} from './logging/logger';
import {buildAipErrorEnvelope} from '../schemas/aip';
import {createInternalStreamRouter} from './routes/internalStreamRouter';
import {
  createMediaCoverRouter,
  type MediaCoverFetchFn,
} from './routes/mediaCoverRouter';
import {createPublicApiRouter} from './routes/publicApiRouter';
import {createMcpRouter} from './mcp';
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
  oauthRegisterMaxRequestsPerMinute?: number;
  publicStagingMaxRequestsPerMinute?: number;
  mcpMaxRequestsPerMinute?: number;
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
        allowMethodOverride: true,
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
          (req.path.startsWith('/api/internal/') &&
            (req.path.endsWith(':stream') ||
              req.path.endsWith(':batchResolveStream') ||
              req.path.endsWith(':streamInsights'))) ||
          req.path.startsWith('/api/media/cover') ||
          req.path === '/mcp' ||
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
    'catalog.parseShelfImage',
    'libraries.uploadMedia',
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
        (rawUrl.startsWith('/trpc') ||
          rawUrl.startsWith('/api/') ||
          rawUrl === '/mcp') &&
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

  // Mount tRPC adapter with post-auth UID rate limiting and structured error logging
  app.use('/trpc', (req, res, next) => {
    res.locals.trpcUidRateLimiter = trpcUidRateLimiter;
    void getBackendModules()
      .then(({trpcMiddleware}) => {
        trpcMiddleware(req, res, next);
      })
      .catch(next);
  });

  // Mount unified first-party internal SSE streams, client log ingestion, and Cloud Tasks worker routes
  app.use(
    createInternalStreamRouter({
      lifecycle,
      getBackendModules,
      clientLogRateLimiter,
      sseRateLimiter,
      sseUidRateLimiter,
      sseConcurrencyTracker,
      sseHeartbeatIntervalMs,
      verifyWorkerOidcToken: options.verifyWorkerOidcToken,
      recordDiagnosticBootLog,
    }),
  );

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

  // Mount OAuth 2.1 discovery, DCR, token/revocation endpoints, OpenAPI 3.1.0 spec, and Public REST v1
  app.use(
    createPublicApiRouter({
      oauthTokenMaxRequestsPerMinute: options.oauthTokenMaxRequestsPerMinute,
      oauthRegisterMaxRequestsPerMinute:
        options.oauthRegisterMaxRequestsPerMinute,
      publicStagingMaxRequestsPerMinute:
        options.publicStagingMaxRequestsPerMinute,
      rateLimitStore: sharedRateLimitStore,
    }),
  );

  // Mount stateless Streamable HTTP Remote MCP Server (`POST /mcp`)
  app.use(
    createMcpRouter({
      maxRequestsPerMinute:
        options.mcpMaxRequestsPerMinute ??
        options.publicStagingMaxRequestsPerMinute,
      rateLimitStore: sharedRateLimitStore,
    }),
  );

  // Dedicated API 404 handler (Express 5 prefix mount catches all unmatched /api/* routes)
  app.use('/api', (req, res) => {
    serverLogger.warn(`[API 404] ${req.method} ${req.originalUrl}`);
    res.status(404).json(
      buildAipErrorEnvelope({
        code: 404,
        status: 'NOT_FOUND',
        message: `Not Found: ${req.method} ${req.originalUrl}`,
      }),
    );
  });

  // Final Express error middleware: reports unexpected 5xx exceptions and returns structured AIP-193 JSON for API/tRPC paths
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
        const message =
          status === 413
            ? 'Payload Too Large'
            : status >= 500
              ? 'Internal Server Error'
              : err instanceof Error
                ? err.message
                : 'Request Error';
        res.status(status).json(
          buildAipErrorEnvelope({
            code: status,
            message,
          }),
        );
        return;
      }
      next(err);
    },
  );

  return app;
}
