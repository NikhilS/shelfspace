import type {ViteDevServer} from 'vite';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import {
  getPublicRuntimeConfigFromEnv,
  validateRuntimeEnv,
} from './src/server/config/env';
import {
  createApiApp,
  getDefaultBackendModules,
  recordDiagnosticBootLog,
} from './src/server/createApiApp';
import {
  injectPublicRuntimeConfigHtml,
  isMissingStaticAssetRequest,
  mountProductionStaticRoutes,
} from './src/server/productionStatic';
import {createRuntimeLifecycle} from './src/server/runtimeLifecycle';
import {serverLogger} from './src/server/logging/logger';

// Clean up non-absolute __dirname that tsx leaks into global scope in Node 22+,
// which crashes createRequire in ESM packages like vite-plugin-pwa
if (
  typeof (globalThis as Record<string, unknown>).__dirname === 'string' &&
  !path.isAbsolute((globalThis as Record<string, unknown>).__dirname as string)
) {
  delete (globalThis as Record<string, unknown>).__dirname;
}

async function startServer() {
  const runtimeEnv = validateRuntimeEnv(process.env);
  const PORT = runtimeEnv.port;
  const HOST = runtimeEnv.host;
  const isProd = runtimeEnv.isProd;
  const enableLiveReload = !isProd && runtimeEnv.enableLiveReload;
  const serverBootId = Date.now().toString(36);
  const lifecycle = createRuntimeLifecycle({initialState: 'booting'});

  serverLogger.info(
    `[server] Booting book(ish) server (mode=${isProd ? 'production' : 'development'}, liveReload=${enableLiveReload ? 'on' : 'off'}, bootId=${serverBootId}, node=${process.version}, pid=${process.pid}, host=${HOST}, port=${PORT})`,
  );

  const app = createApiApp({isProd, lifecycle});
  const httpServer = http.createServer(app);

  // Vite middleware for development (lazy-memoized and warmed after port binds so TCP/health probes succeed immediately)
  let viteServerPromise: Promise<ViteDevServer> | null = null;
  const getViteServer = (): Promise<ViteDevServer> => {
    if (!viteServerPromise) {
      viteServerPromise = import('vite').then(
        async ({createServer: createViteServer}) => {
          const vite = await createViteServer(
            enableLiveReload
              ? {
                  configLoader: 'native',
                  server: {
                    middlewareMode: true,
                    ws: {server: httpServer},
                    hmr: true,
                    watch: {
                      ignored: [
                        '**/dist/**',
                        '**/build/**',
                        '**/playwright-report/**',
                        '**/test-results/**',
                        '**/.git/**',
                      ],
                    },
                    allowedHosts: true,
                  },
                  appType: 'custom',
                  root: process.cwd(),
                }
              : {
                  server: {
                    middlewareMode: true,
                    hmr: false,
                    watch: null,
                    allowedHosts: true,
                  },
                  appType: 'custom',
                  root: process.cwd(),
                },
          );

          // Pre-warm index.html, Tailwind v4 CSS, and the main entry graph after Vite initializes
          // so the first browser visit after a dev-server restart never stalls on cold compilation.
          void (async () => {
            try {
              const rawHtml = fs.readFileSync(
                path.resolve(process.cwd(), 'index.html'),
                'utf-8',
              );
              await vite.transformIndexHtml('/', rawHtml);
              await Promise.allSettled([
                vite.warmupRequest?.('/src/main.tsx'),
                vite.warmupRequest?.('/src/index.css'),
              ]);
              serverLogger.info(
                '[server] Vite entry & Tailwind CSS pipeline warmed',
              );
            } catch (warmupErr) {
              serverLogger.warn(
                {err: warmupErr},
                '[server] Non-fatal Vite warmup warning:',
              );
            }
          })();

          return vite;
        },
      );
    }
    return viteServerPromise;
  };

  if (!isProd) {
    // Prevent browsers & mobile WebViews from serving stale 304-cached /src/* module transforms
    // pointing to outdated /node_modules/.vite/deps/* hashes across dev-server restarts.
    app.use((req, res, next) => {
      if (
        req.path.startsWith('/src/') ||
        req.path.startsWith('/@') ||
        req.path === '/index.html'
      ) {
        delete req.headers['if-none-match'];
        delete req.headers['if-modified-since'];
        res.setHeader(
          'Cache-Control',
          'no-store, no-cache, must-revalidate, max-age=0',
        );
      }
      void getViteServer()
        .then(vite => {
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });

    // If a browser with a stale cached index.html or Service Worker requests a missing module/CSS chunk
    // (e.g. /assets/index-OLDHASH.js), return a strict non-cacheable 404 (never 200 fake JS, which poisons
    // Service Worker caches and crashes ES Module named-export linking before recovery code can execute).
    // index.html's capture-phase <script>/<link> error handler catches this 404 in <100ms, purges SW/caches, and reloads.
    app.use((req, res, next) => {
      void (async () => {
        const url = req.originalUrl || req.url;
        const parsedPath = url.split('?')[0];
        const ext = path.extname(parsedPath).toLowerCase();

        if (
          (req.method === 'GET' || req.method === 'HEAD') &&
          isMissingStaticAssetRequest(parsedPath, ext)
        ) {
          serverLogger.warn(
            `[server] Missing module/static asset requested (${url}); returning 404 stale-asset signal`,
          );
          recordDiagnosticBootLog({
            source: 'server',
            level: 'STALE_ASSET_404',
            message: `Missing dev asset requested: ${parsedPath}`,
            url,
          });
          res
            .status(404)
            .set({
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
              'X-Bookish-Stale-Asset': '1',
            })
            .send(`Stale or missing asset: ${parsedPath}`);
          return;
        }

        if (
          (req.method !== 'GET' && req.method !== 'HEAD') ||
          parsedPath.startsWith('/api/') ||
          parsedPath.startsWith('/trpc') ||
          parsedPath.startsWith('/@') ||
          parsedPath.startsWith('/node_modules/') ||
          (ext && ext !== '.html')
        ) {
          res.status(404).type('text/plain').send(`Not Found: ${parsedPath}`);
          return;
        }
        if (req.method === 'HEAD') {
          res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
            })
            .end();
          return;
        }
        try {
          const vite = await getViteServer();
          let template = fs.readFileSync(
            path.resolve(process.cwd(), 'index.html'),
            'utf-8',
          );
          template = await vite.transformIndexHtml(url, template);
          template = injectPublicRuntimeConfigHtml(
            template,
            getPublicRuntimeConfigFromEnv(process.env),
          );
          // Stamp the dev entry module URL per server boot when HMR is disabled so mobile caches never reuse stale graphs
          if (!enableLiveReload) {
            template = template.replace(
              'src="/src/main.tsx"',
              `src="/src/main.tsx?b=${serverBootId}"`,
            );
          }
          if (typeof req.query._cb === 'string' && req.query._cb.length > 0) {
            res.setHeader('Clear-Site-Data', '"cache"');
          }
          res
            .status(200)
            .set({
              'Content-Type': 'text/html',
              'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
            })
            .end(template);
        } catch (e) {
          const vite = await getViteServer().catch(() => null);
          vite?.ssrFixStacktrace(e as Error);
          serverLogger.error(
            {err: e},
            `[server] Error transforming index.html for ${url}:`,
          );
          next(e);
        }
      })().catch(next);
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    mountProductionStaticRoutes(app, {
      distPath,
      getPublicRuntimeConfig: () => getPublicRuntimeConfigFromEnv(process.env),
      recordDiagnosticBootLog,
    });
  }

  let shuttingDown = false;

  const shutdownGracefully = (signal: 'SIGTERM' | 'SIGINT') => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    serverLogger.info(
      `[server] Received ${signal}; beginning <8s graceful drain...`,
    );
    void lifecycle.beginDrain({
      reason: signal.toLowerCase(),
      server: httpServer,
      timeoutMs: 7_500,
      releaseLeases: async () => {
        const modules = await getDefaultBackendModules().catch(() => null);
        await modules?.enrichmentJobCoordinator?.releaseActiveLeasesForShutdown?.();
      },
      onDrainExtra: async () => {
        if (viteServerPromise) {
          await viteServerPromise
            .then(vite => vite.close())
            .catch(() => undefined);
        }
        if (
          enableLiveReload &&
          typeof httpServer.closeAllConnections === 'function'
        ) {
          httpServer.closeAllConnections();
        }
      },
      exitProcess: code => {
        process.exit(code);
      },
    });
  };

  process.once('SIGTERM', () => shutdownGracefully('SIGTERM'));
  process.once('SIGINT', () => shutdownGracefully('SIGINT'));

  const listenWithRetry = (retries = 20, delay = 500) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && retries > 0 && !shuttingDown) {
        serverLogger.warn(
          `[server] Port ${PORT} in use, retrying in ${delay}ms... (${retries} retries left)`,
        );
        setTimeout(() => {
          listenWithRetry(retries - 1, delay);
        }, delay);
      } else {
        serverLogger.error(
          {err},
          `[server] Failed to bind to ${HOST}:${PORT}:`,
        );
        process.exit(1);
      }
    };

    httpServer.once('error', onError);
    httpServer.listen(PORT, HOST, () => {
      httpServer.off('error', onError);
      serverLogger.info(`[server] Listening on http://${HOST}:${PORT}`);

      // Warm backend modules right after bind and flip /api/ready -> 200 once initialized
      setImmediate(() => {
        const warmBackend = () => {
          void getDefaultBackendModules()
            .then(() => {
              lifecycle.markReady();
              serverLogger.info(
                '[server] Backend modules ready (/api/ready=200)',
              );
            })
            .catch(err => {
              serverLogger.error(
                {err},
                '[server] Error pre-warming backend modules:',
              );
            });
        };
        if (!isProd) {
          void getViteServer()
            .catch(err => {
              serverLogger.error(
                {err},
                '[server] Error initializing Vite server:',
              );
            })
            .finally(warmBackend);
        } else {
          warmBackend();
        }
      });
    });
    return httpServer;
  };

  listenWithRetry();
}

startServer().catch(err => {
  serverLogger.error({err}, '[server] Fatal error starting server:');
  process.exit(1);
});
