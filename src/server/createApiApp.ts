import express from 'express';
import compression from 'compression';
import path from 'path';
import {
  createRateLimiter,
  redactUrlForLog,
  sanitizeLogField,
  securityHeadersMiddleware,
  SseConcurrencyTracker,
} from './middleware/securityGateway';
import {safeIdSchema} from '../schemas/common';
import {createPublicApiRouter} from './routes/publicApiRouter';

export interface LoadedBackendModules {
  trpcMiddleware: express.RequestHandler;
  TokenVerifier: typeof import('./auth').TokenVerifier;
  AllowlistService: typeof import('./auth').AllowlistService;
  LibraryService: typeof import('./services/library').LibraryService;
  enrichmentJobCoordinator?: typeof import('./services/enrichmentJobCoordinator').enrichmentJobCoordinator;
}

export interface CreateApiAppOptions {
  isProd?: boolean;
  loadBackendModules?: () => Promise<LoadedBackendModules>;
  sseMaxConcurrentPerUser?: number;
  clientLogMaxRequestsPerMinute?: number;
  trpcMaxRequestsPerMinute?: number;
  sseMaxRequestsPerMinute?: number;
  sseHeartbeatIntervalMs?: number;
  oauthTokenMaxRequestsPerMinute?: number;
  publicStagingMaxRequestsPerMinute?: number;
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
        {getAdminApp, firebaseConfig},
        {TokenVerifier, AllowlistService},
        {LibraryService},
      ] = await Promise.all([
        import('@trpc/server/adapters/express'),
        import('./trpc/routers/_app'),
        import('./trpc/trpc'),
        import('./services/firebaseAdmin'),
        import('./auth'),
        import('./services/library'),
      ]);

      try {
        getAdminApp();
        console.log(
          `[server] Firebase Admin initialized (project=${firebaseConfig?.projectId || 'default'}, db=${firebaseConfig?.firestoreDatabaseId || '(default)'})`,
        );
      } catch (err) {
        console.error(
          '[server] Failed to initialize Firebase Admin in server.ts:',
          err,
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
          console.error(
            `[tRPC Error] ${type} ${procPath || '<unknown>'} -> ${error.code} (user=${userLabel}): ${singleLineMsg}`,
          );
          if (error.code === 'INTERNAL_SERVER_ERROR' && error.stack) {
            console.error(error.stack);
          }
        },
      });

      return {
        trpcMiddleware,
        TokenVerifier,
        AllowlistService,
        LibraryService,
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

  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);

  // Unauthenticated health check endpoints MUST be defined before any auth middleware
  app.get(['/api/health', '/health'], (_req, res) => {
    res.status(200).json({status: 'ok'});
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
      console.log(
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
          String(req.headers['trpc-accept'] || '').includes('jsonl')
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  // Scoped 15MB parser for base64 image upload / vision endpoints, 2MB default for all other routes
  const imageUploadJsonParser = express.json({limit: '15mb'});
  const defaultJsonParser = express.json({limit: '2mb'});
  app.use((req, res, next) => {
    if (
      req.path.includes('extractBooksFromImage') ||
      req.path.includes('uploadImage')
    ) {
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
        rawUrl.startsWith('/trpc') || rawUrl.startsWith('/api/');
      const isDocNavigation =
        req.method === 'GET' &&
        !rawUrl.startsWith('/src/') &&
        !rawUrl.startsWith('/node_modules/') &&
        !rawUrl.startsWith('/@') &&
        !path.extname(req.path);

      if (status >= 400) {
        console.warn(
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
        console.log(
          `[HTTP ${status}] ${req.method} ${safeUrl} (${durationMs}ms)`,
        );
      }
    });
    next();
  });

  const clientLogRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.clientLogMaxRequestsPerMinute ?? 20,
    keyPrefix: 'client-log',
  });
  const trpcRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.trpcMaxRequestsPerMinute ?? 300,
    keyPrefix: 'trpc',
  });
  const sseRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: options.sseMaxRequestsPerMinute ?? 30,
    keyPrefix: 'sse',
  });
  const sseConcurrencyTracker = new SseConcurrencyTracker(
    options.sseMaxConcurrentPerUser ?? 5,
  );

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

    console.error(
      `${prefix} ${cleanMessage} | url=${cleanUrl} | ua=${cleanUa}`,
    );
    if (cleanStack) {
      console.error(`${prefix} stack: ${cleanStack}`);
    }
    if (cleanMeta) {
      console.error(`${prefix} meta: ${cleanMeta}`);
    }
    res.status(200).json({received: true});
  });

  // Mount tRPC adapter with rate limiting and structured error logging
  app.use('/trpc', trpcRateLimiter, (req, res, next) => {
    void getBackendModules()
      .then(({trpcMiddleware}) => {
        trpcMiddleware(req, res, next);
      })
      .catch(next);
  });

  // Server-Sent Events (SSE) live stream for background bulk enrichment jobs
  app.get('/api/enrichment/stream', sseRateLimiter, (req, res, next) => {
    void (async () => {
      const loadedModules = await getBackendModules();
      const {TokenVerifier, AllowlistService, LibraryService} = loadedModules;
      const enrichmentJobCoordinator =
        loadedModules.enrichmentJobCoordinator ??
        (await import('./services/enrichmentJobCoordinator'))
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
      const token =
        TokenVerifier.extractTokenFromHeader(req.headers.authorization) || '';

      const parsedLibId = safeIdSchema.safeParse(rawLibraryId);
      if (!parsedLibId.success) {
        res.status(400).json({error: 'Missing or invalid libraryId parameter'});
        return;
      }
      const libraryId = parsedLibId.data;

      const user = await TokenVerifier.verify(token);
      if (!user) {
        res.status(401).json({error: 'Unauthorized'});
        return;
      }

      const perms = await AllowlistService.getPermissions(user.email);
      if (!perms.isAppAllowed) {
        res.status(403).json({error: 'Forbidden: User not on allowlist'});
        return;
      }

      try {
        await LibraryService.verifyLibraryAccess(
          user.uid,
          user.email,
          libraryId,
          'viewer',
        );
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

        // Immediately emit current durable job snapshot if one exists
        const initialSnapshot =
          await enrichmentJobCoordinator.getJobStatus(libraryId);
        if (closed || res.writableEnded) {
          cleanupStream();
          return;
        }
        if (initialSnapshot) {
          writeEvent('job:snapshot', initialSnapshot);
        }

        unsubscribe = enrichmentJobCoordinator.subscribeToLibrary(
          libraryId,
          event => {
            writeEvent(event.type, event.payload);
          },
        );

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

  // Mount OAuth 2.0 discovery, token/revocation endpoints, OpenAPI 3.1.0 spec, and Public Staging REST v1
  app.use(
    createPublicApiRouter({
      oauthTokenMaxRequestsPerMinute: options.oauthTokenMaxRequestsPerMinute,
      publicStagingMaxRequestsPerMinute:
        options.publicStagingMaxRequestsPerMinute,
    }),
  );

  // Dedicated API 404 handler (Express 5 prefix mount catches all unmatched /api/* routes)
  app.use('/api', (req, res) => {
    console.warn(`[API 404] ${req.method} ${req.originalUrl}`);
    res.status(404).json({
      error: `Not Found: ${req.method} ${req.originalUrl}`,
    });
  });

  return app;
}
